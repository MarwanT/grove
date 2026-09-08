import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/types'
import { estimateBreadCost, type IngredientPart } from '@/lib/pricing'
import {
  listRecipeParts, listFlourParts, listIngredientPrices, listAdditionalCosts,
} from '@/lib/queries/reference'
import type { PlanBakeInput, UpdateBakePlanInput, RecordProductionInput } from './schema'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SB = SupabaseClient<Database> | any

/** Typed error → route maps to an HTTP status by `instanceof` (see authedRoute). */
export class ProductionServiceError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.name   = 'ProductionServiceError'
    this.status = status
  }
}

const itemsToRpc = (items: { productId: string; plannedQty: number }[]) =>
  items.map(i => ({ product_id: i.productId, planned_qty: i.plannedQty }))

/** A bake plan holds produced products only (loaves). Reject anything else early. */
async function assertProducedProducts(sb: SB, productIds: string[]): Promise<void> {
  if (productIds.length === 0) return
  const { data, error } = await sb.from('products').select('id, cost_class').in('id', productIds)
  if (error) throw new ProductionServiceError(error.message, 500)
  const classById = new Map<string, string>(
    ((data ?? []) as { id: string; cost_class: string }[]).map(p => [p.id, p.cost_class]),
  )
  for (const id of productIds) {
    const cc = classById.get(id)
    if (!cc) throw new ProductionServiceError('Unknown product in bake plan.', 400)
    if (cc !== 'produced') {
      throw new ProductionServiceError('Only produced (baked) products can go on a bake plan.', 400)
    }
  }
}

function groupParts(
  rows: { ingredient_id: string; grams: number }[],
  keyOf: (r: Record<string, unknown>) => string,
): Map<string, IngredientPart[]> {
  const m = new Map<string, IngredientPart[]>()
  for (const r of rows) {
    const k = keyOf(r as unknown as Record<string, unknown>)
    const list = m.get(k) ?? []
    list.push({ ingredient_id: r.ingredient_id, grams: r.grams })
    m.set(k, list)
  }
  return m
}

// ── Plan / edit / delete ─────────────────────────────────────────────────────

export async function planBake(sb: SB, input: PlanBakeInput): Promise<{ bakeId: string }> {
  await assertProducedProducts(sb, input.items.map(i => i.productId))
  const p_bake = {
    planned_bake_at:     input.bakeAt,
    planned_prep_at:     input.prepAt ?? null,
    planned_knead_at:    input.kneadAt ?? null,
    planned_delivery_at: input.deliveryAt ?? null,
    note:                input.note ?? null,
  }
  const { data, error } = await sb.rpc('plan_bake', { p_bake, p_items: itemsToRpc(input.items) })
  if (error) throw new ProductionServiceError(error.message, error.code === '23505' ? 409 : 500)
  return { bakeId: data as string }
}

export async function updateBakePlan(sb: SB, id: string, input: UpdateBakePlanInput): Promise<void> {
  if (input.items !== undefined) {
    await assertProducedProducts(sb, input.items.map(i => i.productId))
    const { data, error } = await sb.rpc('replace_bake_items', { p_bake_id: id, p_items: itemsToRpc(input.items) })
    if (error) throw new ProductionServiceError(error.message, 500)
    if ((data as number) > 0) {
      throw new ProductionServiceError('This bake already has produced items — its plan is locked.', 409)
    }
  }

  const patch: Record<string, unknown> = {}
  if (input.bakeAt     !== undefined) patch.planned_bake_at     = input.bakeAt
  if (input.prepAt     !== undefined) patch.planned_prep_at     = input.prepAt
  if (input.kneadAt    !== undefined) patch.planned_knead_at    = input.kneadAt
  if (input.deliveryAt !== undefined) patch.planned_delivery_at = input.deliveryAt
  if (input.note       !== undefined) patch.note                = input.note
  if (Object.keys(patch).length > 0) {
    const { error } = await sb.from('bakes').update(patch).eq('id', id)
    if (error) throw new ProductionServiceError(error.message, 500)
  }
}

/** Delete a bake plan; blocked (409) once anything has been produced (movements exist). */
export async function deleteBakePlan(sb: SB, id: string): Promise<void> {
  const { count } = await sb
    .from('bake_items').select('id', { count: 'exact', head: true })
    .eq('bake_id', id).gt('produced_qty', 0)
  if ((count ?? 0) > 0) {
    throw new ProductionServiceError('This bake has produced items — cancel or keep it instead of deleting.', 409)
  }
  const { error } = await sb.from('bakes').delete().eq('id', id)
  if (error) throw new ProductionServiceError(error.message, 500)
}

// ── Record production — THE pool writer for production movements ──────────────

export async function recordProduction(
  sb: SB, bakeId: string, input: RecordProductionInput,
): Promise<{ movementCount: number }> {
  const ids = input.items.map(i => i.bakeItemId)
  const { data: rows, error: rowsErr } = await sb
    .from('bake_items')
    .select('id, product:products(recipe_id, flour_composition_id, labor_cost_usd)')
    .eq('bake_id', bakeId)
    .in('id', ids)
  if (rowsErr) throw new ProductionServiceError(rowsErr.message, 500)
  const productByLine = new Map<string, {
    recipe_id: string | null; flour_composition_id: string | null; labor_cost_usd: number
  } | null>(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ((rows ?? []) as any[]).map(r => [r.id, r.product ?? null]),
  )

  const [recipeParts, flourParts, prices, additional] = await Promise.all([
    listRecipeParts(sb), listFlourParts(sb), listIngredientPrices(sb), listAdditionalCosts(sb),
  ])
  const partsByRecipe = groupParts(recipeParts, r => r.recipe_id as string)
  const partsByFlour  = groupParts(flourParts,  r => r.flour_composition_id as string)
  const priceMap = new Map<string, number>(prices.map(p => [p.ingredient_id, p.price_per_gram]))
  const overheadPerUnit = additional
    .filter(c => c.role === 'overhead')
    .reduce((sum, c) => sum + c.amount_per_loaf, 0)

  const rpcItems = input.items.map(i => {
    const prod = productByLine.get(i.bakeItemId)
    if (prod === undefined) throw new ProductionServiceError('Bake line not found for this bake.', 404)
    const perUnitIngredient = prod
      ? estimateBreadCost(prod.recipe_id, prod.flour_composition_id, partsByRecipe, partsByFlour, priceMap)
      : 0
    const laborPerUnit = prod?.labor_cost_usd ?? 0
    return {
      bake_item_id:        i.bakeItemId,
      produced_qty:        i.producedQty,
      ingredient_cost_usd: perUnitIngredient * i.producedQty,
      overhead_cost_usd:   overheadPerUnit   * i.producedQty,
      labor_cost_usd:      laborPerUnit      * i.producedQty,
    }
  })

  const { data, error } = await sb.rpc('record_bake_production', {
    p_bake_id: bakeId, p_run_id: input.runId, p_items: rpcItems,
  })
  if (error) throw new ProductionServiceError(error.message, 500)
  return { movementCount: (data as number) ?? 0 }
}

// ── Reads ────────────────────────────────────────────────────────────────────

const BAKE_COLS =
  'id, bake_number, status, planned_bake_at, planned_prep_at, planned_knead_at, planned_delivery_at, note'

/** Product-based bakes only (inner join to bake_items), newest bake date first. */
export async function listBakePlans(sb: SB) {
  const { data, error } = await sb
    .from('bakes')
    .select(`${BAKE_COLS}, bake_items!inner(id, product_id, planned_qty, produced_qty)`)
    .order('planned_bake_at', { ascending: false })
  if (error) throw error
  return data
}

/** One bake with its plan lines + each line's product (name/class/cost basis). */
export async function getBakePlan(sb: SB, id: string) {
  const { data, error } = await sb
    .from('bakes')
    .select(`${BAKE_COLS}, bake_items(*, product:products(name, cost_class, recipe_id, flour_composition_id, labor_cost_usd))`)
    .eq('id', id)
    .maybeSingle()
  if (error) throw error
  return data
}

/** Σ still-to-produce (planned − produced) per product across LIVE bakes
 *  (status not done/cancelled). Feeds demand reconciliation ("already in production"). */
export async function inProductionByProduct(sb: SB): Promise<Map<string, number>> {
  // SQL aggregate (in_production_by_product): Σ (planned − produced) over live bakes,
  // filtered server-side so it doesn't fetch every lifetime bake_items row.
  const { data, error } = await sb.rpc('in_production_by_product')
  if (error) throw error
  const m = new Map<string, number>()
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const r of (data ?? []) as any[]) {
    m.set(r.product_id, Number(r.outstanding))
  }
  return m
}

import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/types'
import type { BomLineInput, CreateProductInput, UpdateProductInput } from './schema'
import { bomWouldCycle } from './bom'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SB = SupabaseClient<Database> | any

/** Typed error → route maps to an HTTP status by `instanceof` (see authedRoute). */
export class ProductServiceError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.name   = 'ProductServiceError'
    this.status = status
  }
}

/** Map camelCase BOM input → the snake_case shape the create_product RPC reads. */
function bomToRpc(bom: BomLineInput[]) {
  return bom.map(l =>
    l.kind === 'ingredient'
      ? { component_kind: 'ingredient', ingredient_id: l.ingredientId, grams: l.grams }
      : { component_kind: 'product', component_product_id: l.componentProductId, quantity: l.quantity },
  )
}

export type CreateProductResult = { productId: string }

/** Create a product (+ BOM for assembled) atomically via the create_product RPC. */
export async function createProduct(sb: SB, input: CreateProductInput): Promise<CreateProductResult> {
  const product: Record<string, unknown> = {
    name:         input.name,
    cost_class:   input.cost_class,
    section_id:   input.sectionId ?? null,
    menu_visible: input.menuVisible ?? true,
    retail_price: input.retailPrice ?? null,
  }
  if (input.cost_class === 'produced') {
    product.recipe_id            = input.recipeId ?? null
    product.flour_composition_id = input.flourCompositionId ?? null
    product.labor_cost_usd       = input.laborCostUsd ?? 0
  } else if (input.cost_class === 'assembled') {
    product.labor_cost_usd = input.laborCostUsd ?? 0
  } else {
    product.buy_price_usd = input.buyPriceUsd ?? null
  }

  const bom = input.cost_class === 'assembled' ? bomToRpc(input.bom) : []
  const { data, error } = await sb.rpc('create_product', { p_product: product, p_bom: bom })
  if (error) throw new ProductServiceError(error.message, error.code === '23505' ? 409 : 500)
  return { productId: data as string }
}

/**
 * Partial update. If `bom` is present, the whole BOM is replaced first (no
 * in-use lock — BOM edits only affect future cost snapshots). Scalar fields are
 * then applied; the DB shape check rejects fields that don't fit the class.
 */
export async function updateProduct(sb: SB, id: string, input: UpdateProductInput): Promise<void> {
  if (input.bom !== undefined) {
    await assertBomIsValid(sb, id, input.bom)
    const { error } = await sb.rpc('replace_product_bom', { p_product_id: id, p_bom: bomToRpc(input.bom) })
    if (error) throw new ProductServiceError(error.message, 500)
  }

  const patch: Record<string, unknown> = {}
  if (input.name               !== undefined) patch.name                 = input.name
  if (input.sectionId          !== undefined) patch.section_id           = input.sectionId
  if (input.menuVisible        !== undefined) patch.menu_visible         = input.menuVisible
  if (input.retailPrice        !== undefined) patch.retail_price         = input.retailPrice
  if (input.recipeId           !== undefined) patch.recipe_id            = input.recipeId
  if (input.flourCompositionId !== undefined) patch.flour_composition_id = input.flourCompositionId
  if (input.buyPriceUsd        !== undefined) patch.buy_price_usd        = input.buyPriceUsd
  if (input.laborCostUsd       !== undefined) patch.labor_cost_usd       = input.laborCostUsd
  if (input.archived_at        !== undefined) patch.archived_at          = input.archived_at

  if (Object.keys(patch).length > 0) {
    const { error } = await sb.from('products').update(patch).eq('id', id)
    if (error) {
      if (error.code === '23505') throw new ProductServiceError('A product with that name already exists.', 409)
      // Class-shape check (e.g. a resale product given a recipe_id): a bad request, not a 500.
      if (error.code === '23514') throw new ProductServiceError("Those fields don't fit this product's type.", 400)
      throw new ProductServiceError(error.message, 500)
    }
  }
}

/**
 * A BOM only belongs on an assembled product, and it must not create a component
 * cycle (A → B → A). Both are rejected as 4xx before the RPC touches anything.
 */
async function assertBomIsValid(sb: SB, productId: string, bom: BomLineInput[]): Promise<void> {
  const { data: prod, error: pErr } = await sb
    .from('products').select('cost_class').eq('id', productId).maybeSingle()
  if (pErr) throw new ProductServiceError(pErr.message, 500)
  if (!prod) throw new ProductServiceError('Product not found.', 404)
  if (bom.length > 0 && prod.cost_class !== 'assembled') {
    throw new ProductServiceError('Only assembled products can have a bill of materials.', 400)
  }

  const childProductIds = bom
    .filter((l): l is Extract<BomLineInput, { kind: 'product' }> => l.kind === 'product')
    .map(l => l.componentProductId)
  if (childProductIds.length === 0) return

  const { data: edgeRows, error: eErr } = await sb
    .from('product_bom').select('product_id, component_product_id').eq('component_kind', 'product')
  if (eErr) throw new ProductServiceError(eErr.message, 500)
  const edges = new Map<string, string[]>()
  for (const r of (edgeRows ?? []) as { product_id: string; component_product_id: string | null }[]) {
    if (!r.component_product_id) continue
    edges.set(r.product_id, [...(edges.get(r.product_id) ?? []), r.component_product_id])
  }
  if (bomWouldCycle(edges, productId, childProductIds)) {
    throw new ProductServiceError('That bill of materials loops back on itself (a product can’t contain itself).', 400)
  }
}

/** Delete a product; blocked (409) if it's referenced by stock, orders, sales, or another BOM. */
export async function deleteProduct(sb: SB, id: string): Promise<void> {
  const { count } = await sb
    .from('product_movements').select('id', { count: 'exact', head: true }).eq('product_id', id)
  const inUse = (count ?? 0) as number
  if (inUse > 0) {
    throw new ProductServiceError(
      `Product has ${inUse} stock movement${inUse === 1 ? '' : 's'} — archive instead.`, 409,
    )
  }
  const { error } = await sb.from('products').delete().eq('id', id)
  if (error) {
    // order_items / sale_lines / product_bom all reference products ON DELETE RESTRICT;
    // a foreign-key violation means it's in use elsewhere — archive, don't 500.
    if (error.code === '23503') {
      throw new ProductServiceError('Product is used by an order, a sale, or another recipe — archive it instead.', 409)
    }
    throw new ProductServiceError(error.message, 500)
  }
}

const PRODUCT_COLS =
  'id, code, name, cost_class, section_id, menu_visible, retail_price, recipe_id, flour_composition_id, buy_price_usd, labor_cost_usd, archived_at'

/** All products (catalog management view), ordered by code. Embeds the section name. */
export async function listProducts(sb: SB) {
  const { data, error } = await sb
    .from('products')
    .select(`${PRODUCT_COLS}, section:menu_sections(name)`)
    .order('code')
  if (error) throw error
  return data
}

/**
 * A single product with its BOM lines embedded (edit page). The embed is
 * disambiguated with `!product_id`: product_bom has TWO foreign keys to products
 * (`product_id` = the assembled parent, `component_product_id` = a sub-product
 * used inside another BOM), so PostgREST needs the FK named or the embed is
 * ambiguous. We want the parent→lines direction.
 */
export async function getProduct(sb: SB, id: string) {
  const { data, error } = await sb
    .from('products')
    .select(`${PRODUCT_COLS}, product_bom!product_id(*)`)
    .eq('id', id)
    .maybeSingle()
  if (error) throw error
  return data
}

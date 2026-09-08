import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, ProductCostClass } from '@/lib/types'
import { estimateBreadCost, type IngredientPart } from '@/lib/pricing'
import {
  listRecipeParts, listFlourParts, listIngredientPrices, listAdditionalCosts,
} from '@/lib/queries/reference'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SB = SupabaseClient<Database> | any

type ProductCostRow = {
  id: string
  cost_class: ProductCostClass
  recipe_id: string | null
  flour_composition_id: string | null
  buy_price_usd: number | null
  labor_cost_usd: number
}
type BomRow = {
  product_id: string
  component_kind: 'ingredient' | 'product'
  ingredient_id: string | null
  component_product_id: string | null
  grams: number | null
  quantity: number | null
}

/** Everything the per-line COGS computation needs, loaded once per sale. */
export type CostContext = {
  productById:     Map<string, ProductCostRow>
  bomByProduct:    Map<string, BomRow[]>
  partsByRecipe:   Map<string, IngredientPart[]>
  partsByFlour:    Map<string, IngredientPart[]>
  priceMap:        Map<string, number>
  overheadPerUnit: number
}

function pushInto<K, V>(m: Map<K, V[]>, k: K, v: V) {
  const list = m.get(k) ?? []
  list.push(v)
  m.set(k, list)
}

/** Load the product cost model + pricing lookups in one round of queries. */
export async function loadCostContext(sb: SB): Promise<CostContext> {
  const [productsRes, bomRes, recipeParts, flourParts, prices, additional] = await Promise.all([
    sb.from('products').select('id, cost_class, recipe_id, flour_composition_id, buy_price_usd, labor_cost_usd'),
    sb.from('product_bom').select('product_id, component_kind, ingredient_id, component_product_id, grams, quantity'),
    listRecipeParts(sb),
    listFlourParts(sb),
    listIngredientPrices(sb),
    listAdditionalCosts(sb),
  ])
  const products = (productsRes.data ?? []) as ProductCostRow[]
  const bom      = (bomRes.data ?? []) as BomRow[]

  const partsByRecipe = new Map<string, IngredientPart[]>()
  for (const p of recipeParts) pushInto(partsByRecipe, p.recipe_id, { ingredient_id: p.ingredient_id, grams: p.grams })
  const partsByFlour = new Map<string, IngredientPart[]>()
  for (const p of flourParts) pushInto(partsByFlour, p.flour_composition_id, { ingredient_id: p.ingredient_id, grams: p.grams })
  const bomByProduct = new Map<string, BomRow[]>()
  for (const b of bom) pushInto(bomByProduct, b.product_id, b)

  const priceMap = new Map<string, number>(prices.map(p => [p.ingredient_id, p.price_per_gram]))
  const overheadPerUnit = additional
    .filter(c => c.role === 'overhead')
    .reduce((s, c) => s + c.amount_per_loaf, 0)

  return {
    productById: new Map(products.map(p => [p.id, p])),
    bomByProduct, partsByRecipe, partsByFlour, priceMap, overheadPerUnit,
  }
}

/** One line of an assembled product's bill of materials, costed. */
export type AssembledComponent = {
  componentKind: 'ingredient' | 'product'
  id:            string   // ingredient_id or component_product_id
  detail:        string   // "120 g" (ingredient) or "2 ×" (sub-product)
  subtotal:      number
}

/**
 * The per-unit cost split, dispatched on cost class. `total` is the single figure
 * `productUnitCost` returns (they can't drift — it delegates here).
 */
export type CostBreakdown =
  | { kind: 'produced';  ingredients: number; overhead: number; labor: number; total: number }
  | { kind: 'resale';    buy: number; total: number }
  | { kind: 'assembled'; components: AssembledComponent[]; labor: number; total: number }
  | { kind: 'unknown';   total: number }   // product not in the context

/**
 * COGS breakdown for one unit of a product, dispatched on cost class:
 *   produced  → recipe+flour ingredient cost + overhead + prep labor (the same
 *               per-unit figure record_bake_production snapshots at production time)
 *   resale    → buy_price_usd
 *   assembled → Σ(ingredient grams × $/g) + Σ(component qty × component unit cost) +
 *               prep labor, recursing into sub-products; `seen` guards BOM cycles.
 * Missing/unknown inputs contribute 0 — rough-first, never throws mid-sale.
 */
export function productUnitCostBreakdown(
  productId: string, ctx: CostContext, seen: Set<string> = new Set(),
): CostBreakdown {
  const p = ctx.productById.get(productId)
  if (!p) return { kind: 'unknown', total: 0 }
  if (p.cost_class === 'resale') {
    const buy = p.buy_price_usd ?? 0
    return { kind: 'resale', buy, total: buy }
  }
  if (p.cost_class === 'produced') {
    const ingredients = estimateBreadCost(p.recipe_id, p.flour_composition_id, ctx.partsByRecipe, ctx.partsByFlour, ctx.priceMap)
    const overhead    = ctx.overheadPerUnit
    const labor       = p.labor_cost_usd ?? 0
    return { kind: 'produced', ingredients, overhead, labor, total: ingredients + overhead + labor }
  }
  // assembled — recurse over the BOM
  if (seen.has(productId)) return { kind: 'assembled', components: [], labor: 0, total: 0 } // cyclic BOM can't hang
  seen.add(productId)
  const labor = p.labor_cost_usd ?? 0
  const components: AssembledComponent[] = []
  let total = labor
  for (const line of ctx.bomByProduct.get(productId) ?? []) {
    if (line.component_kind === 'ingredient') {
      const grams = line.grams ?? 0
      const subtotal = grams * (ctx.priceMap.get(line.ingredient_id ?? '') ?? 0)
      components.push({ componentKind: 'ingredient', id: line.ingredient_id ?? '', detail: `${grams} g`, subtotal })
      total += subtotal
    } else if (line.component_product_id) {
      const qty = line.quantity ?? 0
      const subtotal = qty * productUnitCost(line.component_product_id, ctx, seen)
      components.push({ componentKind: 'product', id: line.component_product_id, detail: `${qty} ×`, subtotal })
      total += subtotal
    }
  }
  seen.delete(productId)
  return { kind: 'assembled', components, labor, total }
}

/** COGS for one unit — the `total` of {@link productUnitCostBreakdown}. */
export function productUnitCost(productId: string, ctx: CostContext, seen: Set<string> = new Set()): number {
  return productUnitCostBreakdown(productId, ctx, seen).total
}

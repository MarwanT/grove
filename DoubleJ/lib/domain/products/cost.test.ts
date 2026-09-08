import { describe, it, expect } from 'vitest'
import { productUnitCost, productUnitCostBreakdown, type CostContext } from './cost'

// Pull the internal row shapes back out of CostContext so the fixtures are typed.
type ProductRow = CostContext extends { productById: Map<string, infer V> } ? V : never
type BomRow     = CostContext extends { bomByProduct: Map<string, (infer V)[]> } ? V : never
type Part       = { ingredient_id: string; grams: number }

function ctxOf(opts: {
  products: ProductRow[]
  bom?: BomRow[]
  partsByRecipe?: [string, Part[]][]
  partsByFlour?: [string, Part[]][]
  prices?: [string, number][]
  overheadPerUnit?: number
}): CostContext {
  const bomByProduct = new Map<string, BomRow[]>()
  for (const b of opts.bom ?? []) {
    bomByProduct.set(b.product_id, [...(bomByProduct.get(b.product_id) ?? []), b])
  }
  return {
    productById:     new Map(opts.products.map(p => [p.id, p])),
    bomByProduct,
    partsByRecipe:   new Map(opts.partsByRecipe ?? []),
    partsByFlour:    new Map(opts.partsByFlour ?? []),
    priceMap:        new Map(opts.prices ?? []),
    overheadPerUnit: opts.overheadPerUnit ?? 0,
  }
}

// Values are exactly representable in binary float (halves/quarters) so toEqual is safe.

describe('productUnitCostBreakdown — resale', () => {
  it('uses buy price', () => {
    const ctx = ctxOf({ products: [
      { id: 'D', cost_class: 'resale', recipe_id: null, flour_composition_id: null, buy_price_usd: 1.5, labor_cost_usd: 0 },
    ] })
    expect(productUnitCostBreakdown('D', ctx)).toEqual({ kind: 'resale', buy: 1.5, total: 1.5 })
    expect(productUnitCost('D', ctx)).toBe(1.5)
  })

  it('treats a null buy price as 0', () => {
    const ctx = ctxOf({ products: [
      { id: 'D', cost_class: 'resale', recipe_id: null, flour_composition_id: null, buy_price_usd: null, labor_cost_usd: 0 },
    ] })
    expect(productUnitCostBreakdown('D', ctx)).toEqual({ kind: 'resale', buy: 0, total: 0 })
  })
})

describe('productUnitCostBreakdown — produced', () => {
  it('sums recipe + flour ingredients, overhead and labor', () => {
    const ctx = ctxOf({
      products: [{ id: 'P', cost_class: 'produced', recipe_id: 'R', flour_composition_id: 'F', buy_price_usd: null, labor_cost_usd: 1.5 }],
      partsByRecipe: [['R', [{ ingredient_id: 'flour', grams: 500 }]]],
      partsByFlour:  [['F', [{ ingredient_id: 'water', grams: 100 }]]],
      prices:        [['flour', 0.5], ['water', 0.25]],
      overheadPerUnit: 0.5,
    })
    // 500*0.5 + 100*0.25 = 275 ingredients; +0.5 overhead +1.5 labor = 277
    expect(productUnitCostBreakdown('P', ctx)).toEqual({
      kind: 'produced', ingredients: 275, overhead: 0.5, labor: 1.5, total: 277,
    })
    expect(productUnitCost('P', ctx)).toBe(277)
  })

  it('is overhead + labor when there is no recipe', () => {
    const ctx = ctxOf({
      products: [{ id: 'P', cost_class: 'produced', recipe_id: null, flour_composition_id: null, buy_price_usd: null, labor_cost_usd: 1 }],
      overheadPerUnit: 0.5,
    })
    expect(productUnitCostBreakdown('P', ctx)).toEqual({
      kind: 'produced', ingredients: 0, overhead: 0.5, labor: 1, total: 1.5,
    })
  })
})

describe('productUnitCostBreakdown — assembled', () => {
  it('costs ingredient grams + sub-product qty + labor, recursively', () => {
    const ctx = ctxOf({
      products: [
        { id: 'S', cost_class: 'assembled', recipe_id: null, flour_composition_id: null, buy_price_usd: null, labor_cost_usd: 1 },
        { id: 'B', cost_class: 'resale', recipe_id: null, flour_composition_id: null, buy_price_usd: 1.5, labor_cost_usd: 0 },
      ],
      bom: [
        { product_id: 'S', component_kind: 'ingredient', ingredient_id: 'cheese', component_product_id: null, grams: 100, quantity: null },
        { product_id: 'S', component_kind: 'product', ingredient_id: null, component_product_id: 'B', grams: null, quantity: 2 },
      ],
      prices: [['cheese', 0.25]],
    })
    // cheese 100*0.25 = 25; sub-product 2*1.5 = 3; +1 labor = 29
    expect(productUnitCostBreakdown('S', ctx)).toEqual({
      kind: 'assembled',
      components: [
        { componentKind: 'ingredient', id: 'cheese', detail: '100 g', subtotal: 25 },
        { componentKind: 'product', id: 'B', detail: '2 ×', subtotal: 3 },
      ],
      labor: 1,
      total: 29,
    })
    expect(productUnitCost('S', ctx)).toBe(29)
  })
})

describe('productUnitCostBreakdown — edge cases', () => {
  it('returns unknown/0 for a product missing from the context', () => {
    const ctx = ctxOf({ products: [] })
    expect(productUnitCostBreakdown('nope', ctx)).toEqual({ kind: 'unknown', total: 0 })
    expect(productUnitCost('nope', ctx)).toBe(0)
  })

  it('breaks a BOM cycle A→B→A without hanging (cyclic branch costs 0)', () => {
    const ctx = ctxOf({
      products: [
        { id: 'A', cost_class: 'assembled', recipe_id: null, flour_composition_id: null, buy_price_usd: null, labor_cost_usd: 0.5 },
        { id: 'B', cost_class: 'assembled', recipe_id: null, flour_composition_id: null, buy_price_usd: null, labor_cost_usd: 0.25 },
      ],
      bom: [
        { product_id: 'A', component_kind: 'product', ingredient_id: null, component_product_id: 'B', grams: null, quantity: 1 },
        { product_id: 'B', component_kind: 'product', ingredient_id: null, component_product_id: 'A', grams: null, quantity: 1 },
      ],
    })
    // A: 0.5 labor + 1×(B) where B = 0.25 labor + 1×(A-in-seen → 0) = 0.25 → A = 0.75
    expect(productUnitCost('A', ctx)).toBe(0.75)
  })
})

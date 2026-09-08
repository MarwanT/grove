// Phase A · Slice 2 — production (bake-centric) convenience types.
import type { Database, ProductCostClass } from '@/lib/types'

export type Bake     = Database['public']['Tables']['bakes']['Row']
export type BakeItem = Database['public']['Tables']['bake_items']['Row']

/** The product fields the production flow needs to cost + label a bake line. */
export type BakeItemProduct = {
  name: string
  cost_class: ProductCostClass
  recipe_id: string | null
  flour_composition_id: string | null
  labor_cost_usd: number
}

export type BakeItemWithProduct = BakeItem & { product: BakeItemProduct | null }
export type BakeWithItems = Bake & { bake_items: BakeItemWithProduct[] }

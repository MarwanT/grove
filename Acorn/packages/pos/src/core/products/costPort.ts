import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '../types/index'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SB = SupabaseClient<Database> | any

/**
 * The cost port — how the POS learns a product's unit cost when it freezes COGS onto a
 * sale line. A host supplies one (Mallool: its recipe/BOM cost model; DoubleJ: a flat
 * column). Loaded once per sale; `unitCost` never throws and answers 0 for anything it
 * does not know — rough-first, never a blocked sale.
 */
export type CostContext = { unitCost(productId: string): number }
export type CostPort = (sb: SB) => Promise<CostContext>

/** No cost model at all: every line posts with COGS 0. */
export const zeroCostPort: CostPort = async () => ({ unitCost: () => 0 })

/** A flat per-product unit cost read from one column of `products` (the module default). */
export function columnCostPort(column = 'unit_cost_usd'): CostPort {
  return async (sb) => {
    const { data } = await sb.from('products').select(`id, ${column}`)
    const m = new Map<string, number>()
    for (const r of (data ?? []) as Record<string, unknown>[]) {
      const v = Number(r[column])
      if (Number.isFinite(v)) m.set(String(r.id), v)
    }
    return { unitCost: (id: string) => m.get(id) ?? 0 }
  }
}

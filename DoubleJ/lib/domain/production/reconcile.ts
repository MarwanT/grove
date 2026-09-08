import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/types'
import { demandByProduct } from '@/lib/domain/orders/service'
import { onHandMap } from '@/lib/domain/inventory/movements'
import { inProductionByProduct } from './service'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SB = SupabaseClient<Database> | any

export type ReconLine = {
  productId:    string
  name:         string
  demand:       number   // Σ open order_items for this product
  reserved:     number   // = demand — the pool claimed by open orders (soft reservation)
  onHand:       number   // finished-goods pool
  free:         number   // onHand − reserved (may be NEGATIVE = reservations oversold)
  inProduction: number   // planned − produced on live bakes
  toBake:       number   // max(demand − onHand − inProduction, 0)
}

/**
 * "What to bake" reconciliation. For each PRODUCED product with open demand:
 * how many are ordered, how many are on hand, how many are already in production,
 * and the shortfall to bake. Domain→domain read (orders + inventory + production),
 * allowed by the boundary rule. Planning-only — nothing here writes the pool.
 */
export async function reconcileDemand(sb: SB): Promise<ReconLine[]> {
  const [demand, onHand, inProd, productsRes] = await Promise.all([
    demandByProduct(sb),
    onHandMap(sb),
    inProductionByProduct(sb),
    sb.from('products').select('id, name').eq('cost_class', 'produced').is('archived_at', null).order('name'),
  ])
  const products = (productsRes.data ?? []) as { id: string; name: string }[]

  return products
    .map(p => {
      const d  = demand.get(p.id) ?? 0
      const oh = onHand.get(p.id) ?? 0
      const ip = inProd.get(p.id) ?? 0
      return {
        productId: p.id, name: p.name,
        demand: d, reserved: d, onHand: oh, free: oh - d, inProduction: ip,
        toBake: Math.max(d - oh - ip, 0),
      }
    })
    .filter(l => l.demand > 0)   // only products customers actually want
}

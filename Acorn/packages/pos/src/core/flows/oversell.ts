/**
 * A walk-in sale draws from the same pool a host may reserve for orders. `free = onHand −
 * reserved` is what can be sold without shorting a reservation; a cart line whose qty
 * exceeds free "dips into reserved". Only products the host's stock port reports are
 * checked — everything else has no tracked pool. A soft warning: the sale still goes
 * through (the order-holder may be a no-show). Pure so it can be unit-tested.
 */
export type OversellProduct = { id: string; name: string; onHand: number; reserved: number }
export type OversellLine = { productId: string; qty: number }
export type OversellHit = { name: string; over: number }

export function oversellHits(
  lines: OversellLine[],
  tracked: Map<string, OversellProduct>,
): OversellHit[] {
  const hits: OversellHit[] = []
  for (const l of lines) {
    const p = tracked.get(l.productId)
    if (!p) continue
    const free = p.onHand - p.reserved
    if (l.qty > free) hits.push({ name: p.name, over: l.qty - Math.max(free, 0) })
  }
  return hits
}

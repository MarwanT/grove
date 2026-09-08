/**
 * A walk-in sale draws from the same pool orders reserve. `free = onHand − reserved`
 * is what can be sold without shorting an order; a produced cart line whose qty
 * exceeds free "dips into reserved". This is a soft warning only — the sale is still
 * allowed (the order-holder may be a no-show). Pure so it can be unit-tested.
 */
export type OversellProduct = {
  id: string; name: string; cost_class: string; onHand: number; reserved: number
}
export type OversellLine = { productId: string; qty: number }
export type OversellHit = { name: string; over: number }

export function oversellHits(
  lines: OversellLine[],
  byId: Map<string, OversellProduct>,
): OversellHit[] {
  const hits: OversellHit[] = []
  for (const l of lines) {
    const p = byId.get(l.productId)
    if (!p || p.cost_class !== 'produced') continue
    const free = p.onHand - p.reserved
    if (l.qty > free) hits.push({ name: p.name, over: l.qty - Math.max(free, 0) })
  }
  return hits
}

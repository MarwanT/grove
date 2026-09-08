/**
 * Order lifecycle derived from its line quantities — no stored order status. An
 * order is a soft reservation on the pool; each line's OPEN amount nets out what's
 * been fulfilled (handed over) and what's been marked missing (unfulfilled).
 */
export type OrderLineQty = { qty: number; fulfilledQty: number; missingQty: number }

/** Still owed on this line: qty minus what was fulfilled or written off as missing. */
export const openOf = (l: OrderLineQty): number =>
  Math.max(l.qty - l.fulfilledQty - l.missingQty, 0)

export type OrderDisplayStatus = 'cancelled' | 'delivered' | 'unfulfilled' | 'open'
export type OrderLifecycle = {
  deliveredAt: string | null
  cancelledAt: string | null
  lines: OrderLineQty[]
}

/**
 * Badge status: cancelled/delivered win; otherwise "unfulfilled" as soon as any
 * line has been marked missing (obvious at a glance, even if partially delivered);
 * otherwise "open".
 */
export function orderDisplayStatus(o: OrderLifecycle): OrderDisplayStatus {
  if (o.cancelledAt) return 'cancelled'
  if (o.deliveredAt) return 'delivered'
  if (o.lines.some(l => l.missingQty > 0)) return 'unfulfilled'
  return 'open'
}

/**
 * Resolved = off the "open" board: delivered, cancelled, or every line fully
 * accounted for (open == 0 — all fulfilled and/or missing). A partially-missing
 * order that still has open lines is NOT resolved (stays open, badged unfulfilled).
 */
export function isResolved(o: OrderLifecycle): boolean {
  return !!o.deliveredAt || !!o.cancelledAt || o.lines.every(l => openOf(l) === 0)
}

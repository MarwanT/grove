/** A demand line as the write paths build it before sending to /api/demand. */
export type DemandLineInput = { productId: string; qty: number; unitPrice?: number | null }

/**
 * Fold repeated products into one line — summed qty, the FIRST line's price wins.
 *
 * `order_items` is one row per (order, product) (a unique constraint), so sending
 * the same product on two lines trips 23505 and rolls the whole atomic write back.
 * Every demand write path (new order, edit items, pull-subscriptions) folds first,
 * so this lives in the domain layer instead of being re-implemented per form.
 */
export function foldDemandLines(lines: DemandLineInput[]): DemandLineInput[] {
  const merged = new Map<string, DemandLineInput>()
  for (const l of lines) {
    const existing = merged.get(l.productId)
    if (existing) existing.qty += l.qty
    else merged.set(l.productId, { ...l })
  }
  return [...merged.values()]
}

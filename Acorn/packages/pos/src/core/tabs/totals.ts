/**
 * What a tab is worth.
 *
 * Domain-level for the same reason the delivery rules are: the board and the server-backed
 * bill view each had their own copy of this reduce, and both carried the same defect —
 * `qty` was read raw while every delivery read beside it went through `num()`. One
 * non-finite qty made the running total `$NaN`, and because `NaN <= 0` is false, the
 * `disabled` guard on "Confirm & close" evaluated to false and left checkout live on a NaN
 * bill. Money is the last place to be reading a value two ways.
 */
import { num } from './delivery'

/**
 * Money's own coercion — NOT `num`.
 *
 * `num` is specified against the `qty > 0` / `delivered_qty >= 0` column constraints: it
 * floors negatives, which is right for a count and wrong for a price. Running the unit price
 * through it turned a −2.00 line into $0.00, so the board showed a plausible total for a tab
 * the sync schema's `nonnegative()` rejects outright — the display quietly normalising exactly
 * what the sync path hard-fails on. Non-finite still collapses to 0 (there is no sensible
 * alternative), but a negative passes through, stays visible on the line, drags the subtotal
 * down, and `isPayable` refuses the checkout.
 */
const money = (v: number): number => (Number.isFinite(v) ? v : 0)

/** One line's money value. A missing price is 0; qty is a count, so it keeps num(). */
export const lineTotalOf = (i: { qty: number; unitPrice: number | null }): number =>
  num(i.qty) * money(i.unitPrice ?? 0)

/**
 * A SELECTION resolved against the tab as it is NOW — the split/pay panels, where the
 * quantity comes from a map rather than the line.
 *
 * The clamp to `num(i.qty)` is the point, not a nicety: the selection map is only clamped
 * at TAP time, so lowering a line's qty after selecting it left a stale over-selection that
 * was displayed, summed and CHARGED at the old count (the panel read "3", the server was
 * asked for 3, the tab held 1). Every reader — the per-row count, the subtotal, and the
 * lines actually sent to pay/move — must resolve through this one function so display and
 * charge cannot diverge.
 */
export const selectedLinesOf = (
  items: { id: string; qty: number; unitPrice: number | null }[],
  qtyById: Record<string, number>,
): { itemId: string; qty: number; unitPrice: number | null }[] =>
  items
    .map(i => ({ itemId: i.id, qty: Math.min(num(qtyById[i.id] ?? 0), num(i.qty)), unitPrice: i.unitPrice }))
    .filter(l => l.qty > 0)

/** The selection's subtotal — derived from selectedLinesOf so it shows what would be charged. */
export const selectedSubtotalOf = (
  items: { id: string; qty: number; unitPrice: number | null }[],
  qtyById: Record<string, number>,
): number => selectedLinesOf(items, qtyById).reduce((s, l) => s + l.qty * money(l.unitPrice ?? 0), 0)

/** The tab's running total. Always finite, so callers can compare it and mean it. */
export const subtotalOf = (t: { items: { qty: number; unitPrice: number | null }[] }): number =>
  t.items.reduce((s, i) => s + lineTotalOf(i), 0)

/**
 * Is this a bill that can actually be taken?
 *
 * Stated positively on purpose. `total <= 0` is false for NaN, so the old guard *enabled*
 * the button on exactly the input it was meant to reject; `total > 0` is false for NaN, so
 * the same mistake now fails safe. Belt and braces with the num() guards above: those stop
 * NaN arising, this stops it mattering if it ever does.
 */
export const isPayable = (total: number): boolean => Number.isFinite(total) && total > 0

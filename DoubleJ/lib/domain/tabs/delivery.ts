/**
 * How much of a tab has actually reached the table.
 *
 * Domain-level and dependency-free on purpose. Two surfaces read these numbers — the
 * offline board (`TablesBoard`, backed by IndexedDB) and the server-backed bill view
 * (`/pos/tables/[id]`) — and they must agree: a tab that warns "2 still to serve" on the
 * board cannot close silently from the bill. Keeping the rule in one place is what makes
 * that true. The shapes are structural (`{ qty, deliveredQty }`) so both a `LocalTabItem`
 * and a server row satisfy them without either side importing the other's types.
 */

/**
 * Coerce a count, safe against both a missing value and a poisoned one.
 *
 * `?? 0` is not enough: it tests null/undefined only, so a NaN that reached the store — via
 * `Math.min(undefined, qty)` in an older applyQtyChange, or `undefined - n` in drawQty —
 * survives it and then spreads. NaN is sticky and silent: waitingOf's reduce becomes NaN,
 * `waiting > 0` is false, and the badge, the "still to serve" band and the checkout warning
 * all vanish together while the feature looks like it is working.
 *
 * Negatives floor to 0 for the same reason, and the database agrees — `tab_items` carries
 * `check (delivered_qty >= 0)` and `check (qty > 0)`. Unfiltered, a −1 made `waitingOf`
 * compute `max(0, qty − (−1))` and over-report by one, while `isServed` stayed false
 * forever, so the line could never read Served and "Mark all served" was its only exit.
 * No writer produces one today; this keeps that from being load-bearing.
 *
 * Exported because the store's own mutation rules (applyQtyChange, applyDeliveredStep,
 * drawQty) need the same coercion on the raw stored values.
 */
export const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0)

/** A line's served count. */
export const servedOf = (i: { deliveredQty?: number }): number => num(i.deliveredQty)

/**
 * Every unit on this line has been carried out.
 *
 * A poisoned qty (NaN/negative → num() = 0) must read NOT served: `servedOf >= 0` is
 * trivially true, so the old form showed the grey Served pill — steppers disabled, badge
 * quiet, checkout warnings gone — on exactly the line no one can account for. False keeps
 * it visibly un-served instead. (waitingOf stays 0 for such a line on purpose: fabricating
 * a count would be worse than missing one; the un-served row is the honest signal.)
 */
export const isServed = (i: { qty: number; deliveredQty?: number }): boolean => {
  const q = num(i.qty)
  return q > 0 && servedOf(i) >= q
}

/**
 * Units ordered but not yet carried to the table — the number the board badge, the "still
 * to serve" band and both checkout warnings all read.
 *
 * Both sides of the subtraction are guarded. Guarding only the served count still leaves
 * `NaN - 0` to poison the reduce, which is the same silent all-surfaces-vanish failure by
 * the other route.
 */
export const waitingOf = (t: { items: { qty: number; deliveredQty?: number }[] }): number =>
  t.items.reduce((n, i) => n + Math.max(0, num(i.qty) - servedOf(i)), 0)

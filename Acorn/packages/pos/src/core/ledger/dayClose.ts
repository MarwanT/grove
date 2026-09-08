/**
 * End-of-day drawer reconciliation. Design: docs/day-close-2026-08-07.md
 *
 * The drawer is emptied nightly (no float) and tips sit in it alongside sales cash, so
 * expected drawer contents = sale revenue + tips for the business date.
 *
 * The rule this module exists to protect: the drawer physically holds USD *and* LBP
 * notes, while sales are booked USD-canonical at whatever rate applied at each sale.
 * Collapsing both to a single USD total and comparing against a converted count
 * manufactures a variance out of FX drift alone — no cash actually missing. Each
 * currency therefore reconciles in its own native units, and the USD equivalent is
 * derived only afterwards, for the P&L.
 */

/** Native units: `usd` is dollars, `lbp` is Lebanese pounds — never one converted to the other. */
export type CashAmounts = { usd: number; lbp: number }

export type Variance = {
  usd: number
  lbp: number
  /** Signed USD equivalent of the whole variance, for reporting only. Never reconciled with. */
  totalUsd: number
}

/**
 * Counted minus expected, per currency. `rate` is LBP per USD at closing time and is
 * used *only* to express the combined figure; it never participates in either
 * per-currency comparison.
 */
export function computeVariance(
  counted: CashAmounts,
  expected: CashAmounts,
  rate: number | null,
): Variance {
  const usd = counted.usd - expected.usd
  const lbp = counted.lbp - expected.lbp
  const lbpAsUsd = rate != null && rate > 0 ? lbp / rate : 0
  return { usd, lbp, totalUsd: usd + lbpAsUsd }
}

/** True when any LBP is in play, in which case a closing rate is mandatory. */
export function needsRate(counted: CashAmounts, expected: CashAmounts): boolean {
  return counted.lbp > 0 || expected.lbp > 0
}

/** A non-zero variance in either currency must be explained. */
export function requiresNote(v: Variance): boolean {
  return v.usd !== 0 || v.lbp !== 0
}

/** Balanced in both currencies — the only case that closes without a note. */
export const isBalanced = (v: Variance): boolean => v.usd === 0 && v.lbp === 0

/**
 * May a cashier re-count this close? Yes within `windowHours` of the close or its last
 * re-count — the late-customer case, "the count needs redoing before they go home". A
 * calendar-date rule refused the cashier at 00:40 after closing at 00:30, which is exactly
 * when a re-count happens under explicit business days. Reaching back further is owner
 * work; expected is always re-read from the ledger, so a re-count can never hide a shortfall.
 */
export function canCashierRecount(
  close: { closedAt: string; amendedAt: string | null }, now: Date, windowHours = 12,
): boolean {
  const last = Math.max(new Date(close.closedAt).getTime(), close.amendedAt ? new Date(close.amendedAt).getTime() : 0)
  return now.getTime() - last <= windowHours * 3_600_000
}

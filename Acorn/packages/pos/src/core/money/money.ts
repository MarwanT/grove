import type { Currency } from '../config'

/**
 * Normalize an amount to USD-canonical. In LBP mode the amount is divided by the
 * day's rate; in USD mode it passes through. This is the exact rule the receipts
 * service uses (`lib/services/receipts.ts`); extracted here so POS sales (slice 3)
 * reuse it rather than reinventing currency handling.
 */
export function toUsd(amount: number, currency: Currency, rate: number | null): number {
  return currency === 'lbp' ? amount / (rate as number) : amount
}

/**
 * Ceiling for any USD money field a person types or a catalog row stores (a unit price, a
 * tip, a discount). One number, shared: the tab sync schema, the products schema and every
 * entry form must agree, or a value one layer accepts becomes a payload another rejects.
 * Chosen far above any real bill so the only thing it catches is the classic Lebanese-POS
 * typo — an LBP amount keyed into a USD field.
 */
export const PRICE_MAX = 1_000_000

/** One LBP leg in whole pounds, then to the cash step: the same two roundings, in the same
 *  order, that the server and `record_sale` apply. */
const lbpLeg = (usd: number, rate: number, step: number) =>
  Math.round(Math.round(usd * rate) / step) * step

/**
 * What the cashier collects in LBP. The sale and the tip are separate ledger rows and round
 * separately (`amend_sale_tip` rebuilds one without the other), so this rounds each leg and
 * adds them. Rounding the sum instead would show a figure the day close does not expect.
 */
export function lbpDue(totalUsd: number, tipUsd: number, rate: number, cashStep = 1): number {
  return lbpLeg(totalUsd, rate, cashStep) + lbpLeg(tipUsd, rate, cashStep)
}

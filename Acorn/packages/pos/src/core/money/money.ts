import type { ReceiptCurrency } from '../types/index'

/**
 * Normalize an amount to USD-canonical. In LBP mode the amount is divided by the
 * day's rate; in USD mode it passes through. This is the exact rule the receipts
 * service uses (`lib/services/receipts.ts`); extracted here so POS sales (slice 3)
 * reuse it rather than reinventing currency handling.
 */
export function toUsd(amount: number, currency: ReceiptCurrency, rate: number | null): number {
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

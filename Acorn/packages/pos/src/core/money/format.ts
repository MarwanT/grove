/** Money formatting. USD is canonical; LBP is a whole-number currency shown as "LL". */

export function formatUSD(amount: number | null | undefined): string {
  if (amount == null) return '—'
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(amount)
}

/**
 * Higher-precision USD formatter for sub-cent values — per-gram prices,
 * LBP→USD conversions, anything where the standard 2-decimal `formatUSD`
 * would lose meaningful digits ($0.00053 rounding to $0.00).
 */
export function formatUSDFine(amount: number | null | undefined, minDecimals = 3, maxDecimals = 4): string {
  if (amount == null) return '—'
  return new Intl.NumberFormat('en-US', {
    style: 'currency', currency: 'USD',
    minimumFractionDigits: minDecimals,
    maximumFractionDigits: Math.max(minDecimals, maxDecimals),
  }).format(amount)
}

/** LBP is whole notes: no decimals, thousands grouped, "LL" suffix. */
export function formatLbp(n: number, label = 'LL'): string {
  return `${(Math.round(n) || 0).toLocaleString('en-US')} ${label}`   // `|| 0` folds -0 into 0
}

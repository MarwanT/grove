import type { ZodIssue } from 'zod'
import { PRICE_MAX } from '@/lib/domain/money'
import { rateMessage, tipOrDiscountMessage } from './translateMoneyIssue'

/**
 * recordSaleSchema issues → cashier language, for the outbox's entry dry-run. A
 * SIBLING of the tabs translators, not a reuse: the sale schema's paths are camelCase
 * (['lines', i, 'unitPrice']) where the sync payload's are snake_case, and its line
 * issues name a CART line rather than a tab item. The shared money core
 * (rateMessage / tipOrDiscountMessage) is still the single source for the rate and
 * tip/discount sentences — that split is exactly the drift translateMoneyIssue.ts
 * exists to prevent.
 */
export function translateSaleIssue(issue: ZodIssue, lineNames: string[]): string {
  const [head, idx, field] = issue.path
  if (head === 'lines' && typeof idx === 'number') {
    const name = lineNames[idx] ?? `item ${idx + 1}`
    if (field === 'unitPrice') {
      if (issue.code === 'too_small') return `“${name}” has a negative price — fix it before recording.`
      if (issue.code === 'too_big') {
        return `“${name}” is priced over $${PRICE_MAX.toLocaleString('en-US')} — if that was LBP, switch the currency toggle.`
      }
      // invalid_type: a non-finite typed price (e.g. 1e400 → Infinity). zod's own text
      // ("expected number, received number") is unusable, and rateMessage's wording is
      // about the rate — a price needs its own sentence.
      return `“${name}” has an unusable price — re-enter it.`
    }
    if (field === 'qty') return `“${name}” has an invalid quantity — remove and re-add the line.`
    return `“${name}” can't be recorded — remove and re-add the line.`
  }
  if (head === 'usdLbpRate') return rateMessage(issue, 'entry')
  if (head === 'tipUsd' || head === 'discountUsd') return tipOrDiscountMessage('entry')
  if (head === 'note') return 'The note is too long — 500 characters at most.'
  if (head === 'lines') return 'Add at least one item.'
  return "This sale can't be recorded — check the amounts and try again."
}

import type { ZodIssue } from 'zod'
import { PRICE_MAX } from '@/lib/domain/money'

/**
 * Demand-schema issues → cashier language, for the order forms' entry dry-run (§1
 * applied to the third money path). A sibling of translateSaleIssue, standalone —
 * demand has no rate/tip, so nothing is shared with the money core; what IS shared
 * is the rule: the schema is the sole validity source, and its refusals get named
 * sentences at the boundary instead of raw zod paths after a server round-trip.
 */
export function translateDemandIssue(issue: ZodIssue, lineNames: string[]): string {
  const [head, idx, field] = issue.path
  if (head === 'items' && typeof idx === 'number') {
    const name = lineNames[idx] ?? `line ${idx + 1}`
    if (field === 'qty') {
      if (issue.code === 'invalid_type') return `“${name}” — quantities are whole numbers, no fractions.`
      if (issue.code === 'too_big') return `“${name}” has an impossibly large quantity — check it.`
      return `“${name}” needs a quantity above zero.`
    }
    if (field === 'unitPrice') {
      if (issue.code === 'too_small') return `“${name}” has a negative price — fix it before saving.`
      if (issue.code === 'too_big') return `“${name}” is priced over $${PRICE_MAX.toLocaleString('en-US')} — check it.`
      return `“${name}” has an unusable price — re-enter it.`
    }
    return `“${name}” can't be saved — remove and re-add the line.`
  }
  if (head === 'customerId') return 'Pick a customer.'
  if (head === 'deliveryAddress') return 'The delivery address is too long — 500 characters at most.'
  if (head === 'note') return 'The note is too long — 500 characters at most.'
  if (head === 'items') return 'Add at least one product.'
  return "This order can't be saved — check the lines and try again."
}

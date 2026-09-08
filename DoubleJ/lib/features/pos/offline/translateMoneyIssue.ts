import type { ZodIssue } from 'zod'
import { PRICE_MAX } from '@/lib/domain/money'

/**
 * The ONE place zod money issues become cashier language — shared by tabValidity (the
 * nested sync payload) and buildPayInput/buildCheckoutInput (the flat POST bodies).
 *
 * Two translators drifted apart within a single round: one discriminated on issue.code and
 * one did not, so a BLANK rate rendered as "far too large" wherever the second was asked.
 * The dollar figure derives from PRICE_MAX rather than being re-typed per message.
 */
export type MoneyCtx = 'sync' | 'entry'

export const OVER_MONEY_MSG =
  `Tip or discount is over $${PRICE_MAX.toLocaleString('en-US')} — if that was LBP, switch the currency toggle.`

/** The rate's two failure directions are different sentences, keyed on issue.code. */
export function rateMessage(issue: ZodIssue, ctx: MoneyCtx): string {
  if (issue.code === 'too_big') {
    return ctx === 'entry'
      ? 'That USD→LBP rate looks wrong — far too large.'
      : "This bill's USD→LBP rate is out of range — reopen the tab to fix it."
  }
  // too_small, invalid_type (NaN), or the LBP-needs-rate refine: the rate is missing/unusable.
  return ctx === 'entry'
    ? 'Enter the USD→LBP rate.'
    : 'This bill is in LBP but has no USD→LBP rate — reopen the tab to fix it.'
}

export function tipOrDiscountMessage(ctx: MoneyCtx): string {
  return ctx === 'entry'
    ? OVER_MONEY_MSG
    : "This bill's tip or discount is out of range — reopen the tab to fix it."
}

import { describe, expect, it } from 'vitest'
import { lbpDue } from './money'

describe('lbpDue', () => {
  it('without a step is whole pounds', () => {
    expect(lbpDue(1.11, 0, 90000)).toBe(99900)
    expect(lbpDue(10, 0.25, 89950)).toBe(899500 + 22488)
  })

  it.each([
    [1.11, 100000],   // up from 99,900
    [0.56, 50000],    // down from 50,400
    [3, 270000],      // already round
  ])('takes $%s at 90,000 to the nearest 1,000', (usd, lbp) => {
    expect(lbpDue(usd, 0, 90000, 1000)).toBe(lbp)
  })

  // The figures of supabase/proofs/16_lbp_cash_step.sql: the screen and the ledger must agree.
  it('rounds the sale and the tip separately, as the ledger rows are (bite: round the sum)', () => {
    expect(lbpDue(10, 0.25, 89950, 1000)).toBe(900000 + 22000)
    expect(lbpDue(1.105, 1.105, 90000, 1000)).toBe(99000 + 99000)   // the sum would give 199,000
  })
})

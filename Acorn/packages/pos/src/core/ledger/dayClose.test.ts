import { describe, it, expect } from 'vitest'
import { computeVariance, needsRate, requiresNote, isBalanced, canCashierRecount } from './dayClose'

const cash = (usd: number, lbp = 0) => ({ usd, lbp })

describe('computeVariance', () => {
  it('is zero in both currencies when the count matches', () => {
    const v = computeVariance(cash(150, 900_000), cash(150, 900_000), 90_000)
    expect(v.usd).toBe(0)
    expect(v.lbp).toBe(0)
    expect(v.totalUsd).toBe(0)
  })

  it('reports a shortfall as negative, per currency', () => {
    const v = computeVariance(cash(140, 880_000), cash(150, 900_000), 90_000)
    expect(v.usd).toBe(-10)
    expect(v.lbp).toBe(-20_000)
  })

  it('keeps the two currencies independent — USD can be over while LBP is short', () => {
    const v = computeVariance(cash(160, 880_000), cash(150, 900_000), 90_000)
    expect(v.usd).toBe(10)
    expect(v.lbp).toBe(-20_000)
  })

  // The trap this module exists to avoid: sales were booked at one rate and the drawer
  // is counted at another. Reconciling per currency must stay clean regardless.
  it('does NOT manufacture a variance when the closing rate differs from the sale rate', () => {
    const expected = cash(0, 900_000)   // an LBP-only day
    const counted  = cash(0, 900_000)   // every pound accounted for
    const atSaleRate  = computeVariance(counted, expected, 90_000)
    const atCloseRate = computeVariance(counted, expected, 89_000)
    expect(atSaleRate.lbp).toBe(0)
    expect(atCloseRate.lbp).toBe(0)
    // Only the reporting figure moves with the rate; the reconciliation itself doesn't.
    expect(atSaleRate.totalUsd).toBe(0)
    expect(atCloseRate.totalUsd).toBe(0)
  })

  it('converts an LBP variance into the USD equivalent at the closing rate', () => {
    const v = computeVariance(cash(0, 810_000), cash(0, 900_000), 90_000)
    expect(v.lbp).toBe(-90_000)
    expect(v.totalUsd).toBe(-1)
  })

  it('combines both currencies into totalUsd', () => {
    const v = computeVariance(cash(145, 810_000), cash(150, 900_000), 90_000)
    expect(v.totalUsd).toBe(-6)   // −$5 cash, −90,000 LBP = −$1
  })

  it('ignores LBP in totalUsd when no rate is supplied', () => {
    const v = computeVariance(cash(145, 0), cash(150, 0), null)
    expect(v.totalUsd).toBe(-5)
  })

  it('treats a non-positive rate as absent rather than dividing by it', () => {
    const v = computeVariance(cash(0, 90_000), cash(0, 0), 0)
    expect(Number.isFinite(v.totalUsd)).toBe(true)
    expect(v.totalUsd).toBe(0)
  })
})

describe('needsRate', () => {
  it('is false for a USD-only day', () => {
    expect(needsRate(cash(150), cash(150))).toBe(false)
  })
  it('is true when LBP was taken', () => {
    expect(needsRate(cash(150), cash(150, 900_000))).toBe(true)
  })
  it('is true when LBP was counted even if none was expected', () => {
    expect(needsRate(cash(150, 50_000), cash(150))).toBe(true)
  })
})

describe('requiresNote / isBalanced', () => {
  it('a balanced close needs no note', () => {
    const v = computeVariance(cash(150, 900_000), cash(150, 900_000), 90_000)
    expect(isBalanced(v)).toBe(true)
    expect(requiresNote(v)).toBe(false)
  })
  it('an LBP-only discrepancy still requires a note', () => {
    const v = computeVariance(cash(150, 899_000), cash(150, 900_000), 90_000)
    expect(requiresNote(v)).toBe(true)
  })
  it('a USD-only discrepancy requires a note', () => {
    const v = computeVariance(cash(149, 900_000), cash(150, 900_000), 90_000)
    expect(requiresNote(v)).toBe(true)
  })
})

describe('canCashierRecount', () => {
  const closedAt = '2026-09-09T22:30:00.000Z'
  it('allows a re-count within 12 hours of the close, across midnight', () => {
    expect(canCashierRecount({ closedAt, amendedAt: null }, new Date('2026-09-09T22:40:00.000Z'))).toBe(true)
    expect(canCashierRecount({ closedAt, amendedAt: null }, new Date('2026-09-10T10:29:00.000Z'))).toBe(true)
  })
  it('refuses after the window', () => {
    expect(canCashierRecount({ closedAt, amendedAt: null }, new Date('2026-09-10T10:31:00.000Z'))).toBe(false)
  })
  it('a re-count restarts the window from the amendment', () => {
    expect(canCashierRecount({ closedAt, amendedAt: '2026-09-10T09:00:00.000Z' }, new Date('2026-09-10T20:00:00.000Z'))).toBe(true)
  })
})

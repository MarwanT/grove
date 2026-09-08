import { describe, it, expect } from 'vitest'
import { lineTotalOf, subtotalOf, selectedLinesOf, selectedSubtotalOf, isPayable } from './totals'

/**
 * Money arithmetic that cannot produce NaN, and a payable check that cannot be fooled by one.
 *
 * Both surfaces used to reduce over a raw `qty`. One non-finite value made the running total
 * `$NaN` — and because `NaN <= 0` is false, the `disabled` guard on "Confirm & close"
 * evaluated to false and left checkout live on a NaN bill.
 */
describe('lineTotalOf / subtotalOf', () => {
  it('multiplies qty by price', () => {
    expect(lineTotalOf({ qty: 3, unitPrice: 2.5 })).toBe(7.5)
  })

  it('treats a missing price as 0 rather than a hole in the arithmetic', () => {
    expect(lineTotalOf({ qty: 3, unitPrice: null })).toBe(0)
  })

  it('stays finite when a line carries a poisoned qty', () => {
    expect(lineTotalOf({ qty: NaN, unitPrice: 5 })).toBe(0)
    const t = { items: [{ qty: NaN, unitPrice: 5 }, { qty: 2, unitPrice: 3 }] }
    expect(subtotalOf(t)).toBe(6)
    expect(Number.isFinite(subtotalOf(t))).toBe(true)
  })

  it('ignores a negative qty instead of subtracting from the bill', () => {
    expect(subtotalOf({ items: [{ qty: -4, unitPrice: 5 }, { qty: 1, unitPrice: 5 }] })).toBe(5)
  })

  it('is 0 for an empty tab', () => {
    expect(subtotalOf({ items: [] })).toBe(0)
  })
})

describe('isPayable', () => {
  it('accepts a real amount', () => {
    expect(isPayable(12.5)).toBe(true)
  })

  it('rejects nothing-to-pay', () => {
    expect(isPayable(0)).toBe(false)
    expect(isPayable(-1)).toBe(false)
  })

  it('rejects NaN — the case the old `total <= 0` guard let through', () => {
    // `NaN <= 0` is false, so the old predicate ENABLED checkout on exactly the input it
    // was meant to reject. Stated positively, the same mistake fails safe.
    expect(NaN <= 0).toBe(false)          // documents why the old form was wrong
    expect(isPayable(NaN)).toBe(false)
    expect(isPayable(Infinity)).toBe(false)
  })
})

describe('money vs count coercion', () => {
  it('lets a negative PRICE through so it is visible, rather than reading as $0', () => {
    // num() floors negatives — right for a count, wrong for money. Running the price through
    // it made a -2.00 line render $0.00, so the board showed a plausible total for a tab the
    // sync schema rejects outright: the display normalising exactly what sync hard-fails on.
    expect(lineTotalOf({ qty: 1, unitPrice: -2 })).toBe(-2)
    expect(subtotalOf({ items: [{ qty: 1, unitPrice: -2 }, { qty: 1, unitPrice: 5 }] })).toBe(3)
  })

  it('still refuses a checkout whose total a bad price dragged to nothing', () => {
    expect(isPayable(subtotalOf({ items: [{ qty: 1, unitPrice: -5 }, { qty: 1, unitPrice: 5 }] }))).toBe(false)
  })

  it('still floors a negative QTY, which is a count', () => {
    expect(lineTotalOf({ qty: -3, unitPrice: 5 })).toBe(0)
  })
})

describe('selectedSubtotalOf', () => {
  const items = [
    { id: 'a', qty: 3, unitPrice: 2 },
    { id: 'b', qty: 1, unitPrice: 10 },
  ]

  it('prices only what is selected, at the selected quantity', () => {
    expect(selectedSubtotalOf(items, { a: 2 })).toBe(4)
    expect(selectedSubtotalOf(items, { a: 2, b: 1 })).toBe(14)
  })

  it('is 0 when nothing is selected', () => {
    expect(selectedSubtotalOf(items, {})).toBe(0)
  })

  it('stays finite on a poisoned selection', () => {
    expect(selectedSubtotalOf(items, { a: NaN })).toBe(0)
    expect(Number.isFinite(selectedSubtotalOf([{ id: 'a', qty: 1, unitPrice: NaN }], { a: 1 }))).toBe(true)
  })

  // Round 14: the selection map is clamped only at TAP time, so lowering a line after
  // selecting it left a stale over-selection that was displayed AND charged at the old
  // count. Everything must resolve through selectedLinesOf against the tab as it is now.
  it('clamps a stale over-selection to the line\'s current qty', () => {
    expect(selectedLinesOf(items, { a: 3 })).toEqual([{ itemId: 'a', qty: 3, unitPrice: 2 }])
    const lowered = [{ id: 'a', qty: 1, unitPrice: 2 }]
    expect(selectedLinesOf(lowered, { a: 3 })).toEqual([{ itemId: 'a', qty: 1, unitPrice: 2 }])
    expect(selectedSubtotalOf(lowered, { a: 3 })).toBe(2)   // charged = shown = 1 × $2
  })

  it('drops lines whose clamped selection is zero (incl. a line that vanished)', () => {
    expect(selectedLinesOf(items, { a: 0, b: 1 })).toEqual([{ itemId: 'b', qty: 1, unitPrice: 10 }])
    expect(selectedLinesOf([{ id: 'a', qty: NaN, unitPrice: 2 }], { a: 2 })).toEqual([])
  })
})

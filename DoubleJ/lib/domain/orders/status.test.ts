import { describe, it, expect } from 'vitest'
import { openOf, orderDisplayStatus, isResolved, type OrderLineQty } from './status'

const line = (qty: number, fulfilledQty = 0, missingQty = 0): OrderLineQty => ({ qty, fulfilledQty, missingQty })

describe('openOf', () => {
  it('nets fulfilled and missing off qty', () => {
    expect(openOf(line(10, 3, 2))).toBe(5)
  })
  it('never goes below zero', () => {
    expect(openOf(line(4, 3, 3))).toBe(0)
  })
})

describe('orderDisplayStatus', () => {
  const lines = [line(4, 1, 0)]
  it('cancelled wins over everything', () => {
    expect(orderDisplayStatus({ deliveredAt: 'x', cancelledAt: 'x', lines })).toBe('cancelled')
  })
  it('delivered wins over open/unfulfilled', () => {
    expect(orderDisplayStatus({ deliveredAt: 'x', cancelledAt: null, lines })).toBe('delivered')
  })
  it('unfulfilled when any line has missing and not delivered/cancelled', () => {
    expect(orderDisplayStatus({ deliveredAt: null, cancelledAt: null, lines: [line(4, 1, 2)] })).toBe('unfulfilled')
  })
  it('open otherwise', () => {
    expect(orderDisplayStatus({ deliveredAt: null, cancelledAt: null, lines: [line(4, 1, 0)] })).toBe('open')
  })
})

describe('isResolved', () => {
  it('delivered / cancelled are resolved', () => {
    expect(isResolved({ deliveredAt: 'x', cancelledAt: null, lines: [line(4)] })).toBe(true)
    expect(isResolved({ deliveredAt: null, cancelledAt: 'x', lines: [line(4)] })).toBe(true)
  })
  it('fully-accounted (all fulfilled and/or missing) is resolved', () => {
    expect(isResolved({ deliveredAt: null, cancelledAt: null, lines: [line(4, 1, 3), line(2, 2, 0)] })).toBe(true)
  })
  it('a still-open line keeps it unresolved even if another line is missing', () => {
    expect(isResolved({ deliveredAt: null, cancelledAt: null, lines: [line(4, 0, 4), line(2, 0, 0)] })).toBe(false)
  })
})

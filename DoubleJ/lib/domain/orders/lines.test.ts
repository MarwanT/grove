import { describe, it, expect } from 'vitest'
import { foldDemandLines } from './lines'

describe('foldDemandLines', () => {
  it('passes distinct products through unchanged', () => {
    expect(foldDemandLines([
      { productId: 'a', qty: 2, unitPrice: 5 },
      { productId: 'b', qty: 1, unitPrice: 3 },
    ])).toEqual([
      { productId: 'a', qty: 2, unitPrice: 5 },
      { productId: 'b', qty: 1, unitPrice: 3 },
    ])
  })

  it('sums qty for repeated products, first price wins', () => {
    expect(foldDemandLines([
      { productId: 'a', qty: 2, unitPrice: 5 },
      { productId: 'a', qty: 3, unitPrice: 9 },
    ])).toEqual([{ productId: 'a', qty: 5, unitPrice: 5 }])
  })

  it('folds three occurrences and preserves first-seen order', () => {
    expect(foldDemandLines([
      { productId: 'b', qty: 1 },
      { productId: 'a', qty: 1 },
      { productId: 'b', qty: 4 },
      { productId: 'a', qty: 2 },
    ])).toEqual([
      { productId: 'b', qty: 5 },
      { productId: 'a', qty: 3 },
    ])
  })

  it('keeps the first line’s null price even when a later line has one', () => {
    expect(foldDemandLines([
      { productId: 'a', qty: 1, unitPrice: null },
      { productId: 'a', qty: 1, unitPrice: 4 },
    ])).toEqual([{ productId: 'a', qty: 2, unitPrice: null }])
  })

  it('does not mutate the input array or its objects', () => {
    const input = [
      { productId: 'a', qty: 2, unitPrice: 5 },
      { productId: 'a', qty: 3, unitPrice: 9 },
    ]
    const snapshot = structuredClone(input)
    foldDemandLines(input)
    expect(input).toEqual(snapshot)
  })

  it('returns empty for empty input', () => {
    expect(foldDemandLines([])).toEqual([])
  })
})

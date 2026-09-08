import { describe, it, expect } from 'vitest'
import { oversellHits, type OversellProduct } from './oversell'

const P = (over: Partial<OversellProduct> & { id: string }): OversellProduct => ({
  name: over.id, cost_class: 'produced', onHand: 0, reserved: 0, ...over,
})
const byId = (ps: OversellProduct[]) => new Map(ps.map(p => [p.id, p]))

describe('oversellHits', () => {
  it('no hit when free covers the qty', () => {
    const m = byId([P({ id: 'a', name: 'Olive', onHand: 10, reserved: 4 })]) // free 6
    expect(oversellHits([{ productId: 'a', qty: 5 }], m)).toEqual([])
  })

  it('hits when qty exceeds free, reporting the amount over', () => {
    const m = byId([P({ id: 'a', name: 'Olive', onHand: 10, reserved: 6 })]) // free 4
    expect(oversellHits([{ productId: 'a', qty: 6 }], m)).toEqual([{ name: 'Olive', over: 2 }])
  })

  it('reports the whole qty when already oversold (free negative)', () => {
    const m = byId([P({ id: 'a', name: 'Olive', onHand: 3, reserved: 6 })]) // free -3
    expect(oversellHits([{ productId: 'a', qty: 2 }], m)).toEqual([{ name: 'Olive', over: 2 }])
  })

  it('ignores non-produced products (resale has no reservation-backed pool here)', () => {
    const m = byId([P({ id: 'a', name: 'Cola', cost_class: 'resale', onHand: 0, reserved: 5 })])
    expect(oversellHits([{ productId: 'a', qty: 3 }], m)).toEqual([])
  })

  it('ignores unknown products', () => {
    expect(oversellHits([{ productId: 'x', qty: 3 }], byId([]))).toEqual([])
  })

  it('collects hits across multiple lines', () => {
    const m = byId([
      P({ id: 'a', name: 'Olive', onHand: 1, reserved: 0 }),  // free 1
      P({ id: 'b', name: 'Plain', onHand: 5, reserved: 0 }),  // free 5
    ])
    expect(oversellHits([{ productId: 'a', qty: 3 }, { productId: 'b', qty: 2 }], m))
      .toEqual([{ name: 'Olive', over: 2 }])
  })
})

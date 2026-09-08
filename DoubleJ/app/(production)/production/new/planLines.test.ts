import { describe, it, expect } from 'vitest'
import { addProductToPlanLines, type PlanLine } from './planLines'

// Deterministic id generator for assertions.
const ids = () => { let n = 0; return () => `id${++n}` }
const blank = (): PlanLine => ({ tempId: 'blank', productId: '', productName: '', qty: '' })

describe('addProductToPlanLines', () => {
  it('replaces a single pristine blank row on first add', () => {
    const out = addProductToPlanLines([blank()], { productId: 'a', productName: 'Olive', qty: 5 }, ids())
    expect(out).toEqual([{ tempId: 'id1', productId: 'a', productName: 'Olive', qty: '5' }])
  })

  it('appends when existing lines are non-blank', () => {
    const start: PlanLine[] = [{ tempId: 't1', productId: 'a', productName: 'Olive', qty: '2' }]
    const out = addProductToPlanLines(start, { productId: 'b', productName: 'Plain', qty: 3 }, ids())
    expect(out).toEqual([
      { tempId: 't1', productId: 'a', productName: 'Olive', qty: '2' },
      { tempId: 'id1', productId: 'b', productName: 'Plain', qty: '3' },
    ])
  })

  it('bumps the qty of an existing line for the same product', () => {
    const start: PlanLine[] = [{ tempId: 't1', productId: 'a', productName: 'Olive', qty: '2' }]
    const out = addProductToPlanLines(start, { productId: 'a', productName: 'Olive', qty: 4 }, ids())
    expect(out).toEqual([{ tempId: 't1', productId: 'a', productName: 'Olive', qty: '6' }])
  })

  it('treats a non-numeric existing qty as 0 when bumping', () => {
    const start: PlanLine[] = [{ tempId: 't1', productId: 'a', productName: 'Olive', qty: '' }]
    const out = addProductToPlanLines(start, { productId: 'a', productName: 'Olive', qty: 4 }, ids())
    expect(out).toEqual([{ tempId: 't1', productId: 'a', productName: 'Olive', qty: '4' }])
  })

  it('keeps a half-typed blank row when appending a different product', () => {
    const start: PlanLine[] = [{ tempId: 't1', productId: '', productName: '', qty: '2' }]
    const out = addProductToPlanLines(start, { productId: 'b', productName: 'Plain', qty: 3 }, ids())
    expect(out).toEqual([
      { tempId: 't1', productId: '', productName: '', qty: '2' },   // not pristine → preserved
      { tempId: 'id1', productId: 'b', productName: 'Plain', qty: '3' },
    ])
  })

  it('does not mutate the input array', () => {
    const start: PlanLine[] = [{ tempId: 't1', productId: 'a', productName: 'Olive', qty: '2' }]
    const snap = structuredClone(start)
    addProductToPlanLines(start, { productId: 'a', productName: 'Olive', qty: 1 }, ids())
    expect(start).toEqual(snap)
  })
})

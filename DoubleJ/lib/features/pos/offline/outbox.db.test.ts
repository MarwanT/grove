/**
 * The outbox's entry boundary (round 21 M2): validity has one source — the REAL sale
 * schema, dry-run at enqueue — so a payload the server would refuse is never stored,
 * never flashed as recorded, never poisoned. Plus the two per-row strip primitives.
 */
// @vitest-environment node
import 'fake-indexeddb/auto'
import { describe, it, expect, beforeEach } from 'vitest'
import { getDB } from './db'
import { enqueueSale, listByStatus, discardFailed, retryFailedOne, putRows } from './outbox'

const P1 = '11111111-2222-4000-8000-000000000001'

const base = (over: object = {}) => ({
  id: crypto.randomUUID(),
  currency: 'usd' as const,
  lines: [{ productId: P1, qty: 1, unitPrice: 5 }],
  ...over,
})

beforeEach(async () => {
  const db = await getDB()
  await db.clear('outbox')
})

describe('enqueueSale — the schema guards the door', () => {
  it('a negative price is refused, NAMING the cart line, and nothing is stored', async () => {
    // The real producer: a stray minus in the decimal keyboard — Number('-3') || 0 === -3.
    const r = await enqueueSale(base({ lines: [{ productId: P1, qty: 1, unitPrice: -3 }] }), ['Croissant'])
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.message).toContain('Croissant')
    expect(await listByStatus('pending')).toHaveLength(0)
  })

  it('a non-finite price (1e400 → Infinity) is refused with a usable sentence', async () => {
    const r = await enqueueSale(base({ lines: [{ productId: P1, qty: 1, unitPrice: Infinity }] }), ['Latte'])
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.message).toContain('Latte')
      expect(r.message).not.toContain('expected number')   // zod's raw text must never surface
    }
    expect(await listByStatus('pending')).toHaveLength(0)
  })

  it('an over-ceiling price and an over-cap note are refused; store stays empty', async () => {
    expect((await enqueueSale(base({ lines: [{ productId: P1, qty: 1, unitPrice: 2_000_000 }] }), ['Cake'])).ok).toBe(false)
    expect((await enqueueSale(base({ note: 'x'.repeat(501) }))).ok).toBe(false)
    expect(await listByStatus('pending')).toHaveLength(0)
  })

  it('a valid sale stores the PARSED payload with the id preserved and the note trimmed', async () => {
    const id = crypto.randomUUID()
    const r = await enqueueSale(base({ id, note: '  two croissants  ' }), ['Croissant'])
    expect(r.ok).toBe(true)
    const [row] = await listByStatus('pending')
    expect(row.id).toBe(id)
    expect(row.payload.id).toBe(id)              // the idempotency key survives the parse
    expect(row.payload.note).toBe('two croissants')
    expect(row.lineNames).toEqual(['Croissant'])
  })

  it('an id-less input still stores a stamped id — the key every replay must carry', async () => {
    // The schema's id is .optional(); storing parsed.data without re-stamping would let
    // the server mint a fresh id per retry — a double-posted sale on lost-response.
    const r = await enqueueSale(base({ id: undefined }))
    expect(r.ok).toBe(true)
    const [row] = await listByStatus('pending')
    expect(row.payload.id).toBe(row.id)
    expect(row.id).toMatch(/^[0-9a-f-]{36}$/)
  })

  it('a $0 freebie line stays recordable', async () => {
    const r = await enqueueSale(base({ lines: [{ productId: P1, qty: 1, unitPrice: 0 }] }))
    expect(r.ok).toBe(true)
  })
})

describe('the per-row strip primitives', () => {
  const seed = async () => {
    const a = await enqueueSale(base(), ['A'])
    const b = await enqueueSale(base(), ['B'])
    if (!a.ok || !b.ok) throw new Error('seed failed')
    await putRows([
      { ...a.row, status: 'failed', last_error: 'HTTP 409' },
      { ...b.row, status: 'failed', last_error: 'HTTP 409' },
    ])
    return { a: a.row.seq!, b: b.row.seq! }
  }

  it('retryFailedOne re-queues ONLY its row — the neighbor stays failed', async () => {
    const { a } = await seed()
    expect(await retryFailedOne(a)).toBe(true)
    expect(await listByStatus('pending')).toHaveLength(1)
    expect(await listByStatus('failed')).toHaveLength(1)   // b untouched — a queue-wide sweep would take it too
  })

  it('discardFailed deletes only a FAILED row; pending and synced refuse', async () => {
    const { a, b } = await seed()
    await retryFailedOne(b)                                 // b is pending again
    expect(await discardFailed(b)).toBe(false)              // live money in flight — refused
    expect(await discardFailed(a)).toBe(true)
    expect(await listByStatus('failed')).toHaveLength(0)
    expect(await listByStatus('pending')).toHaveLength(1)   // b survives
  })
})

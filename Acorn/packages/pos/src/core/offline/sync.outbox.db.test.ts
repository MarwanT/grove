/**
 * The sales drain's first real suite (round 21 — the outbox inherits the tabs
 * invariants). Pins the failure-partition CLIENT semantics: a definitive 4xx parks the
 * row and the pass DRAINS ON (the wedge is dead), while a transient breaks the pass
 * with everything behind it untouched (deliberate — when the server is down, hammering
 * the queue helps nobody). The server half of the partition lives in
 * lib/domain/ledger/service.test.ts; classify.test.ts pins the middle link. No single
 * test can span the chain — each link goes red on its own revert.
 */
// @vitest-environment node
import 'fake-indexeddb/auto'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { getDB } from './db'
import { enqueueSale, listByStatus, putRows } from './outbox'
import { drain } from './sync'

const P1 = '11111111-2222-4000-8000-000000000001'

const sale = (id: string) => ({
  id, currency: 'usd' as const,
  lines: [{ productId: P1, qty: 1, unitPrice: 5 }],
})

const A = '11111111-2222-4000-8000-0000000000aa'
const B = '11111111-2222-4000-8000-0000000000bb'

/** fetch stub answering per sale id — the body IS the payload, so the id is in it. */
const fetchAnswering = (byId: Record<string, { status: number; body?: object }>) =>
  vi.fn(async (_url: string, init?: { body?: string }) => {
    const id = JSON.parse(init?.body ?? '{}').id as string
    const a = byId[id] ?? { status: 200, body: { ok: true } }
    return new Response(JSON.stringify(a.body ?? { ok: true }), {
      status: a.status, headers: { 'Content-Type': 'application/json' },
    })
  })

beforeEach(async () => {
  const db = await getDB()
  await db.clear('outbox')
  vi.unstubAllGlobals()
  vi.stubGlobal('navigator', { onLine: true })
})

describe('the sales drain — partition client semantics', () => {
  it('a clean pass syncs every row in order', async () => {
    await enqueueSale(sale(A))
    await enqueueSale(sale(B))
    vi.stubGlobal('fetch', fetchAnswering({}))
    await drain()
    expect(await listByStatus('synced')).toHaveLength(2)
    expect(await listByStatus('pending')).toHaveLength(0)
  })

  it('THE WEDGE PIN: a 4xx at the head parks that row and the one behind it still drains — same pass', async () => {
    // Round 21 M1's shape: pre-fix, the deleted-product refusal arrived as a 500 and
    // the head row blocked the whole FIFO queue forever. Post-fix it arrives as a 409;
    // this pins that the drain's fail branch skips and continues.
    await enqueueSale(sale(A), ['Croissant'])
    await enqueueSale(sale(B))
    const f = fetchAnswering({ [A]: { status: 409, body: { error: 'Something this sale references no longer exists' } } })
    vi.stubGlobal('fetch', f)
    await drain()
    const failed = await listByStatus('failed')
    expect(failed).toHaveLength(1)
    expect(failed[0].id).toBe(A)
    expect(failed[0].last_error).toContain('no longer exists')   // the strip's reason, readable at last
    expect((await listByStatus('synced')).map(r => r.id)).toEqual([B])   // B drained in the SAME pass
  })

  it('a transient 5xx at the head breaks the pass — the row stays pending and B is NOT posted', async () => {
    // Deliberate topology, pinned as such: when the server is down every row would
    // fail; back off instead of burning the queue.
    await enqueueSale(sale(A))
    await enqueueSale(sale(B))
    const f = fetchAnswering({ [A]: { status: 500, body: { error: 'boom' } } })
    vi.stubGlobal('fetch', f)
    await drain()
    const pending = await listByStatus('pending')
    expect(pending.map(r => r.id).sort()).toEqual([A, B].sort())
    expect(pending.find(r => r.id === A)?.attempts).toBe(1)
    expect(f).toHaveBeenCalledTimes(1)   // B never posted this pass
  })

  it('a network throw behaves like a transient: pending + break', async () => {
    await enqueueSale(sale(A))
    await enqueueSale(sale(B))
    const f = vi.fn(async () => { throw new TypeError('Failed to fetch') })
    vi.stubGlobal('fetch', f)
    await drain()
    expect(await listByStatus('pending')).toHaveLength(2)
    expect(f).toHaveBeenCalledTimes(1)
  })

  it('a row orphaned mid-drain (syncing) is reset to pending even offline', async () => {
    const r = await enqueueSale(sale(A))
    if (!r.ok) throw new Error('seed failed')
    await putRows([{ ...r.row, status: 'syncing' }])
    vi.stubGlobal('navigator', { onLine: false })
    const f = vi.fn()
    vi.stubGlobal('fetch', f)
    await drain()
    expect(await listByStatus('pending')).toHaveLength(1)
    expect(f).not.toHaveBeenCalled()   // offline: reset happened, nothing was sent
  })
})

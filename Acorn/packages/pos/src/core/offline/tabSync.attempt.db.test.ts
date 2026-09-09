// @vitest-environment node
import 'fake-indexeddb/auto'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { getDB } from './db'
import {
  getLocal, beginAttempt, markAttemptCommitted, clearAttempt, applyPaidLines,
  checkoutLocal, cancelTab, hydrateTabs, snapshotSyncMarks, markSyncing, markSyncedIfUnchanged, markClosedElsewhere,
  addOrIncrement, renameTab, addCustomItem, stepQty, stepDeliveredQty, markAllDelivered, removeItem, moveItems,
  ATTEMPT_EDIT_MSG,
} from './tabsStore'
import { drainTabs, buildSendable } from './tabSync'
import { serverTabsSchema } from '../tabs/serverTab'
import type { LocalTab } from './types'

const TAB = '11111111-2222-4000-8000-000000000001'
const A   = '11111111-2222-4000-8000-00000000000a'
const B   = '11111111-2222-4000-8000-00000000000b'
const SALE = '11111111-2222-4000-8000-00000000005a'

async function putLocal(t: Partial<LocalTab> & { id: string }) {
  const db = await getDB()
  await db.put('tabs', {
    label: 'T', status: 'open', note: null, saleId: null,
    openedAt: '2026-09-02T10:00:00.000Z', closedAt: null,
    items: [
      { id: A, productId: null, name: 'Latte', qty: 2, unitPrice: 5, deliveredQty: 0 },
      { id: B, productId: null, name: 'Cake',  qty: 1, unitPrice: 4, deliveredQty: 0 },
    ],
    checkout: null, sync: 'dirty', attempts: 0, lastError: null,
    updatedAt: '2026-09-02T10:00:00.000Z', ...t,
  } as LocalTab)
}
const wipe = async () => { const db = await getDB(); await db.clear('tabs') }

beforeEach(async () => {
  await wipe()
  vi.unstubAllGlobals()
})

describe('the attempt lifecycle', () => {
  it('begin is one-at-a-time, and attempt writes are CAS-invisible (no updatedAt bump, no dirty flip)', async () => {
    await putLocal({ id: TAB, sync: 'clean' })
    const before = (await getLocal(TAB))!
    const a = await beginAttempt(TAB, { saleId: SALE, lines: [{ itemId: A, qty: 1 }], currency: 'usd' })
    expect(a.ok && a.attempt.state).toBe('pending')
    expect(await beginAttempt(TAB, { saleId: crypto.randomUUID(), lines: [], currency: 'usd' }))
      .toEqual({ ok: false, reason: 'exists' })
    const after = (await getLocal(TAB))!
    expect(after.updatedAt).toBe(before.updatedAt)   // sync-metadata, like `sync` itself
    expect(after.sync).toBe('clean')
  })

  it('survives a reconcile and shields the tab from the ghost-prune', async () => {
    await putLocal({ id: TAB, sync: 'clean' })
    await beginAttempt(TAB, { saleId: SALE, lines: [{ itemId: A, qty: 1 }], currency: 'usd' })
    const marks = await snapshotSyncMarks()
    // Adopt: the payload knows nothing of the attempt; the local one must be carried over.
    await hydrateTabs([{
      id: TAB, label: 'From server', status: 'open', note: null, sale_id: null,
      opened_at: '2026-09-02T10:00:00+00:00', closed_at: null, tab_items: [],
    }], marks)
    expect((await getLocal(TAB))!.paymentAttempt?.saleId).toBe(SALE)
    // Prune: absent from the server's open set twice over — still spared.
    vi.stubGlobal('navigator', { onLine: true })
    await hydrateTabs([], await snapshotSyncMarks())
    await hydrateTabs([], await snapshotSyncMarks())
    expect(await getLocal(TAB)).toBeDefined()
  })

  it('applyPaidLines clears its attempt in the SAME transaction as the mirror', async () => {
    await putLocal({ id: TAB })
    await beginAttempt(TAB, { saleId: SALE, lines: [{ itemId: A, qty: 1 }], currency: 'usd' })
    await markAttemptCommitted(TAB, SALE, false)
    const out = await applyPaidLines(TAB, [{ itemId: A, qty: 1 }], SALE, false)
    expect(out).toEqual({ applied: true, closed: false })
    const t = (await getLocal(TAB))!
    expect(t.paymentAttempt).toBeFalsy()
    expect(t.items.find(i => i.id === A)?.qty).toBe(1)
  })

  it('a mirror that cannot apply reports WHY and still settles its attempt', async () => {
    await putLocal({ id: TAB, status: 'closed', sync: 'clean', closedAt: '2026-09-02T10:01:00.000Z' })
    const db = await getDB()
    const row = (await db.get('tabs', TAB))!
    await db.put('tabs', { ...row, paymentAttempt: { saleId: SALE, lines: [], currency: 'usd', state: 'committed', at: 'x' } })
    const out = await applyPaidLines(TAB, [{ itemId: A, qty: 1 }], SALE, false)
    expect(out).toEqual({ applied: false, reason: 'row-closed' })
    expect((await getLocal(TAB))!.paymentAttempt).toBeFalsy()
    expect(await applyPaidLines('11111111-2222-4000-8000-0000000000ff', [], crypto.randomUUID(), false))
      .toEqual({ applied: false, reason: 'row-missing' })
  })

  it('clearAttempt only clears its own saleId', async () => {
    await putLocal({ id: TAB })
    await beginAttempt(TAB, { saleId: SALE, lines: [], currency: 'usd' })
    await clearAttempt(TAB, crypto.randomUUID())
    expect((await getLocal(TAB))!.paymentAttempt?.saleId).toBe(SALE)
    await clearAttempt(TAB, SALE)
    expect((await getLocal(TAB))!.paymentAttempt).toBeFalsy()
  })
})

/**
 * Round 17 M1, executable: the attempt is a LOCK on reconciliation. Whether the reconcile's
 * payload was read before or after the charge committed is unknowable client-side, so the
 * adopt must not touch a tab holding an attempt — the local row stays PRE-payment and the
 * mirror's delta applies exactly once, whichever payload arrives.
 */
describe('the attempt freezes the pull', () => {
  const serverPayload = (qty: number) => [{
    id: TAB, label: 'T', status: 'open' as const, note: null, sale_id: null,
    opened_at: '2026-09-02T10:00:00+00:00', closed_at: null,
    tab_items: [
      { id: A, product_id: null, label: 'Latte', qty, unit_price_usd: 5, delivered_qty: 0, product: null },
      { id: B, product_id: null, label: 'Cake', qty: 1, unit_price_usd: 4, delivered_qty: 0, product: null },
    ],
  }]

  it.each([
    ['POST-commit (already decremented)', 1],   // the reviewer's reproduction: adopt+replay drew twice
    ['pre-commit (stale)', 3],                  // the race the other way: adopt would REVERT the payment
  ])('a %s payload is not adopted; the replay lands exactly once', async (_label, serverQty) => {
    await putLocal({ id: TAB, sync: 'clean', items: [
      { id: A, productId: null, name: 'Latte', qty: 3, unitPrice: 5, deliveredQty: 0 },
      { id: B, productId: null, name: 'Cake', qty: 1, unitPrice: 4, deliveredQty: 0 },
    ] })
    await beginAttempt(TAB, { saleId: SALE, lines: [{ itemId: A, qty: 2 }], currency: 'usd' })
    await markAttemptCommitted(TAB, SALE, false)
    // The reconcile lands mid-ambiguity (a reload after the app was killed post-commit).
    await hydrateTabs(serverPayload(serverQty), await snapshotSyncMarks())
    const afterAdopt = (await getLocal(TAB))!
    expect(afterAdopt.items.find(i => i.id === A)?.qty).toBe(3)   // untouched: pre-payment
    expect(afterAdopt.paymentAttempt?.state).toBe('committed')
    // The custodian's replay (applyPaidLines) — once.
    await applyPaidLines(TAB, [{ itemId: A, qty: 2 }], SALE, false)
    const t = (await getLocal(TAB))!
    expect(t.items.map(i => [i.name, i.qty])).toEqual([['Latte', 1], ['Cake', 1]])   // == server truth
    expect(t.paymentAttempt).toBeFalsy()
    // And the next push tells the server the truth, never `items: []`.
    const { payload, problem } = buildSendable(t)
    expect(problem).toBeNull()
    expect(payload.items.map(i => [i.id, i.qty])).toEqual([[A, 1], [B, 1]])
  })
})

/**
 * Round 17 M2/m1: the STORE refuses status transitions under an attempt — a second
 * window's React guard cannot see this row's attempt (notify() is per-window), and a
 * closed/void tab with an attempt is a cell no drain, band or Retry can reach.
 */
describe('no status transition under an attempt', () => {
  it('checkoutLocal and cancelTab decline, and say why', async () => {
    await putLocal({ id: TAB })
    await beginAttempt(TAB, { saleId: SALE, lines: [{ itemId: A, qty: 1 }], currency: 'usd' })
    expect(await checkoutLocal(TAB, { currency: 'usd' })).toBe('attempt-unresolved')
    expect(await cancelTab(TAB)).toBe('attempt-unresolved')
    const t = (await getLocal(TAB))!
    expect(t.status).toBe('open')
    expect(t.checkout).toBeNull()
    // committed is refused the same way — the mirror hasn't landed.
    await markAttemptCommitted(TAB, SALE, false)
    expect(await checkoutLocal(TAB, { currency: 'usd' })).toBe('attempt-unresolved')
  })

  it('beginAttempt refuses non-open tabs and reports a missing row as gone', async () => {
    await putLocal({ id: TAB, status: 'closed', sync: 'clean', closedAt: '2026-09-02T10:01:00.000Z' })
    expect(await beginAttempt(TAB, { saleId: SALE, lines: [], currency: 'usd' }))
      .toEqual({ ok: false, reason: 'not-open' })
    expect(await beginAttempt('11111111-2222-4000-8000-0000000000ee', { saleId: SALE, lines: [], currency: 'usd' }))
      .toEqual({ ok: false, reason: 'gone' })
  })
})

/**
 * Round 19 M2, closed as a class: EVERY user edit answers through the store's one gate,
 * so an attempt-held row refuses them all — not just the transitions someone remembered
 * to guard. Each case seeds an edit the mutator would REALLY apply (a fresh label, an
 * unserved line, an existing item id…), so a reverted gate makes the row change and the
 * test go red — a refusal test on a no-op edit would pass vacuously.
 */
describe('the edit gate — no user edit under an attempt', () => {
  const TAB2 = '11111111-2222-4000-8000-000000000002'

  it('every single-row edit mutator refuses and writes nothing', async () => {
    await putLocal({ id: TAB })
    await beginAttempt(TAB, { saleId: SALE, lines: [{ itemId: A, qty: 1 }], currency: 'usd' })
    const before = (await getLocal(TAB))!
    expect(await addOrIncrement(TAB, { id: crypto.randomUUID(), name: 'Flat white', retail_price: 6 }))
      .toBe('attempt-unresolved')
    expect(await renameTab(TAB, 'New name')).toBe('attempt-unresolved')
    expect(await addCustomItem(TAB, 'Espresso', 3)).toBe('attempt-unresolved')
    expect(await stepQty(TAB, A, +1)).toBe('attempt-unresolved')
    const step = await stepDeliveredQty(TAB, A, +1)
    expect(step.refusal).toBe('attempt-unresolved')
    expect(step.step).toBeNull()   // the fold never ran — there is no count to act on
    expect(await markAllDelivered(TAB)).toBe('attempt-unresolved')
    expect(await removeItem(TAB, A)).toBe('attempt-unresolved')
    // The row is byte-identical: no items, no label, no served counts, no dirty flip,
    // no updatedAt bump — the gate refused before fn ever saw the row.
    expect(await getLocal(TAB)).toEqual(before)
    // A committed attempt refuses the same way — the mirror hasn't landed yet.
    await markAttemptCommitted(TAB, SALE, false)
    expect(await stepQty(TAB, A, +1)).toBe('attempt-unresolved')
  })

  it('moveItems refuses when the SOURCE holds an attempt — paid lines must not walk', async () => {
    await putLocal({ id: TAB })
    await putLocal({ id: TAB2, items: [] })
    await beginAttempt(TAB, { saleId: SALE, lines: [{ itemId: A, qty: 2 }], currency: 'usd' })
    const r = await moveItems(TAB, TAB2, [{ itemId: A, qty: 2 }])
    expect(r).toEqual({ ok: false, error: ATTEMPT_EDIT_MSG })
    expect((await getLocal(TAB))!.items).toHaveLength(2)
    expect((await getLocal(TAB2))!.items).toHaveLength(0)
  })

  it('moveItems refuses when the TARGET holds an attempt — its mirror settles a frozen row', async () => {
    await putLocal({ id: TAB })
    await putLocal({ id: TAB2, items: [] })
    await beginAttempt(TAB2, { saleId: SALE, lines: [], currency: 'usd' })
    const r = await moveItems(TAB, TAB2, [{ itemId: A, qty: 1 }])
    expect(r).toEqual({ ok: false, error: ATTEMPT_EDIT_MSG })
    expect((await getLocal(TAB))!.items).toHaveLength(2)
    expect((await getLocal(TAB2))!.items).toHaveLength(0)
  })

  it('after the attempt resolves, the same edits apply', async () => {
    await putLocal({ id: TAB })
    await beginAttempt(TAB, { saleId: SALE, lines: [{ itemId: A, qty: 1 }], currency: 'usd' })
    await clearAttempt(TAB, SALE)
    expect(await stepQty(TAB, A, +1)).toBeNull()
    expect((await getLocal(TAB))!.items.find(i => i.id === A)?.qty).toBe(3)
  })
})

describe('checkoutLocal closes once', () => {
  it('a laggy double-tap cannot re-mint the checkout sale id', async () => {
    await putLocal({ id: TAB })
    await checkoutLocal(TAB, { currency: 'usd' })
    const first = (await getLocal(TAB))!.checkout?.saleId
    await checkoutLocal(TAB, { currency: 'usd', tipUsd: 2 })   // the second tap
    const t = (await getLocal(TAB))!
    expect(t.checkout?.saleId).toBe(first)
    expect(t.checkout?.tipUsd).toBeUndefined()   // the second write never happened
  })
})

/**
 * Round 16 M2, executable: a dirty tab whose payment mirror has not landed must NEVER be
 * pushed as-is — sync_tab's whole-tab delete+reinsert would put the paid lines back on the
 * open server tab, and the final checkout would charge them again.
 */
describe('the drain vs attempts', () => {
  it('replays a COMMITTED mirror first: the pushed payload no longer carries the paid line', async () => {
    vi.stubGlobal('navigator', { onLine: true })
    const bodies: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (_url: unknown, init?: { body?: string }) => {
      bodies.push(init?.body ?? '')
      return new Response(JSON.stringify({ ok: true, status: 'open', saleId: null }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }))
    await putLocal({ id: TAB })   // dirty, holds A(qty 2) + B
    const db = await getDB()
    const row = (await db.get('tabs', TAB))!
    await db.put('tabs', { ...row, paymentAttempt: { saleId: SALE, lines: [{ itemId: A, qty: 2 }], currency: 'usd', state: 'committed', serverClosed: false, at: 'x' } })
    await drainTabs()
    expect(bodies.length).toBeGreaterThan(0)
    const payload = JSON.parse(bodies[0])
    // The paid line A was mirrored away BEFORE anything was sent.
    expect(payload.items.map((i: { id: string }) => i.id)).toEqual([B])
    expect((await getLocal(TAB))!.paymentAttempt).toBeFalsy()
  })

  it('never pushes a tab with a PENDING attempt — the outcome is not the drain\'s to decide', async () => {
    vi.stubGlobal('navigator', { onLine: true })
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({ ok: true, status: 'open', saleId: null }), { status: 200 }))
    vi.stubGlobal('fetch', fetchSpy)
    await putLocal({ id: TAB })
    await beginAttempt(TAB, { saleId: SALE, lines: [{ itemId: A, qty: 2 }], currency: 'usd' })
    await drainTabs()
    expect(fetchSpy).not.toHaveBeenCalled()
    expect((await getLocal(TAB))!.paymentAttempt?.state).toBe('pending')
  })
})

/**
 * Round 18 M1/M5, executable: the freeze covers the RESPONSE path. An attempt born while
 * the tab's pre-payment send was on the wire means that send may conclude NOTHING — not
 * "clean" (the reconcile would then adopt sync_tab's raced replace and resurrect the paid
 * lines) and not "closed elsewhere" (that mints the unrepresentable closed+pending cell).
 */
describe('a send concluded under a newborn attempt concludes nothing', () => {
  const arm = async () => {
    await putLocal({ id: TAB })                       // dirty, A(2) + B(1)
    const sent = (await getLocal(TAB))!.updatedAt     // the payload snapshot the drain took
    await markSyncing(TAB)                            // POST on the wire
    const began = await beginAttempt(TAB, { saleId: SALE, lines: [{ itemId: A, qty: 2 }], currency: 'usd' })
    expect(began.ok).toBe(true)                       // mid-flight birth is allowed…
    return sent
  }

  it('markSyncedIfUnchanged returns the row to dirty instead of blessing the stale send', async () => {
    const sent = await arm()
    await markSyncedIfUnchanged(TAB, null, sent)      // …but its response is void
    const t = (await getLocal(TAB))!
    expect(t.sync).toBe('dirty')
    expect(t.paymentAttempt?.state).toBe('pending')
    // The self-heal: after the payment resolves, the next push carries post-mirror truth —
    // never the pre-payment set that sync_tab's raced replace put back server-side.
    await markAttemptCommitted(TAB, SALE, false)
    await applyPaidLines(TAB, [{ itemId: A, qty: 2 }], SALE, false)
    const { payload, problem } = buildSendable((await getLocal(TAB))!)
    expect(problem).toBeNull()
    expect(payload.items.map(i => [i.id, i.qty])).toEqual([[B, 1]])
  })

  it('markClosedElsewhere declines too — closed+pending stays unrepresentable', async () => {
    await arm()
    await markClosedElsewhere(TAB)
    const t = (await getLocal(TAB))!
    expect(t.status).toBe('open')
    expect(t.sync).toBe('dirty')
    expect(t.paymentAttempt?.state).toBe('pending')
    expect(t.lastError).toBeNull()                    // no phantom conflict notice either
  })
})

describe('the custodian', () => {
  it('replays a committed mirror on a CLEAN tab — no dirty queue required', async () => {
    // Round 17 m2: the replay lived inside the dirty loop, so the paid-deferred case (a
    // clean tab whose mirror threw) was never replayed and "finishes automatically" was
    // fiction. The custodian sweeps attempts on their own, whatever the sync state.
    vi.stubGlobal('navigator', { onLine: true })
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }))
    vi.stubGlobal('fetch', fetchSpy)
    await putLocal({ id: TAB, sync: 'clean' })
    const db = await getDB()
    const row = (await db.get('tabs', TAB))!
    await db.put('tabs', { ...row, paymentAttempt: { saleId: SALE, lines: [{ itemId: A, qty: 2 }], currency: 'usd', state: 'committed', serverClosed: false, at: new Date().toISOString() } })
    await drainTabs()
    const t = (await getLocal(TAB))!
    expect(t.paymentAttempt).toBeFalsy()
    expect(t.items.map(i => i.id)).toEqual([B])   // A fully drawn → removed, like any paid-off line
  })

  it('replays a committed mirror OFFLINE — the exit needs no network', async () => {
    // Round 18 M4: one isOnline() gate in front of both custodian jobs left an offline
    // device unable to exit the committed cell (Resolve needs the probe too), so the
    // store's attempt refusals kept the table unclosable for the whole outage. The replay
    // is local-only and now runs regardless; only the probe branch needs the network.
    vi.stubGlobal('navigator', { onLine: false })
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    await putLocal({ id: TAB, sync: 'clean' })
    const db = await getDB()
    const row = (await db.get('tabs', TAB))!
    await db.put('tabs', { ...row, paymentAttempt: { saleId: SALE, lines: [{ itemId: A, qty: 2 }], currency: 'usd', state: 'committed', serverClosed: false, at: new Date().toISOString() } })
    await drainTabs()
    expect((await getLocal(TAB))!.paymentAttempt).toBeFalsy()
    expect(fetchSpy).not.toHaveBeenCalled()   // no probe, no push — purely the local mirror
  })

  it('settles a LEGACY pending attempt on a closed tab via the read-only probe', async () => {
    vi.stubGlobal('navigator', { onLine: true })
    vi.stubGlobal('fetch', vi.fn(async (url: unknown) => {
      if (String(url).includes('/payments/')) {
        return new Response(JSON.stringify({ recorded: true, tabClosed: true }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      return new Response(JSON.stringify({ ok: true, status: 'open', saleId: null }), { status: 200 })
    }))
    await putLocal({
      id: TAB, status: 'closed', sync: 'clean', closedAt: '2026-09-02T10:00:00.000Z',
      paymentAttempt: { saleId: SALE, lines: [{ itemId: A, qty: 2 }], currency: 'usd', state: 'pending', at: '2026-09-02T09:00:00.000Z' },
    } as never)
    await drainTabs()
    expect((await getLocal(TAB))!.paymentAttempt).toBeFalsy()   // probed, settled, cleared
  })

  it('a young not-recorded legacy pending is left alone (the grace window)', async () => {
    vi.stubGlobal('navigator', { onLine: true })
    vi.stubGlobal('fetch', vi.fn(async (url: unknown) =>
      String(url).includes('/payments/')
        ? new Response(JSON.stringify({ recorded: false }), { status: 200, headers: { 'Content-Type': 'application/json' } })
        : new Response(JSON.stringify({ ok: true, status: 'open', saleId: null }), { status: 200 })))
    await putLocal({
      id: TAB, status: 'void', sync: 'clean', closedAt: '2026-09-02T10:00:00.000Z',
      paymentAttempt: { saleId: SALE, lines: [], currency: 'usd', state: 'pending', at: new Date().toISOString() },
    } as never)
    await drainTabs()
    expect((await getLocal(TAB))!.paymentAttempt?.state).toBe('pending')   // too young to declare dead
  })
})

// sanity: the hydrate payload in this file matches the real schema
it('the test payload parses against serverTabsSchema', () => {
  expect(serverTabsSchema.safeParse([{
    id: TAB, label: 'From server', status: 'open', note: null, sale_id: null,
    opened_at: '2026-09-02T10:00:00+00:00', closed_at: null, tab_items: [],
  }]).success).toBe(true)
})

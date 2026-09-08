/**
 * The IndexedDB-backed half of the tab store, run against a real (in-memory) store.
 *
 * Every other test in this folder exercises a pure function that was deliberately split out
 * so it could be tested. `hydrateTabs` never was — it needs a database — and it is where
 * this branch's reconcile bugs have landed: counts rolled back from a stale snapshot, a
 * whole-record skip that let the board resurrect a voided line, a string compare that
 * ranked two timestamp formats by punctuation, and an unclamped merge. All four are
 * invisible to a pure-function suite, which is why they kept shipping.
 */
import 'fake-indexeddb/auto'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { getDB } from './db'
import {
  hydrateTabs, applyPaidLines, moveItems, openTab, addOrIncrement, addCustomItem, checkoutLocal, retryFailedTabs,
  getLocal, onTabsChange, stepDeliveredQty, markSyncedIfUnchanged, markSyncFailed,
  markSyncing, reconcileFromServer, snapshotSyncMarks, clearConflict, reopenLocal,
  beginAttempt, clearAttempt, failedExit, countFailedByExit,
} from './tabsStore'
import type { ServerTab } from '@/lib/domain/tabs/serverTab'
import { buildPayload } from './tabSync'
import { syncTabSchema } from '@/lib/domain/tabs/schema'
import type { LocalTab } from './types'

// PostgREST's shape, which is NOT toISOString's — the mismatch finding #3 is about.
const pgIso = (iso: string) => iso.replace(/\.(\d{3})Z$/, '.$1+00:00')

const serverTab = (over: Partial<ServerTab> & { id: string }): ServerTab => ({
  label: 'T1', status: 'open', note: null, sale_id: null,
  opened_at: pgIso('2026-08-27T07:00:00.000Z'), closed_at: null, tab_items: [], ...over,
})
const serverItem = (over: { id: string; qty: number; delivered_qty?: number | null; label?: string }) => ({
  product_id: null, label: over.label ?? 'Espresso', unit_price_usd: 2,
  delivered_qty: over.delivered_qty ?? 0, product: null, ...over,
})

/** Write a local tab straight in, bypassing the mutators, so a test can set `sync`/stamps. */
async function putLocal(t: Partial<LocalTab> & { id: string }) {
  const db = await getDB()
  await db.put('tabs', {
    label: 'T1', status: 'open', note: null, saleId: null,
    openedAt: '2026-08-27T07:00:00.000Z', closedAt: null, items: [], checkout: null,
    sync: 'clean', attempts: 0, lastError: null, updatedAt: '2026-08-27T07:00:00.000Z', ...t,
  } as LocalTab)
}

beforeEach(async () => {
  const db = await getDB()
  await db.clear('tabs')
})

describe('hydrateTabs — adopting the server\'s open set', () => {
  const ITEM = 'aaaaaaaa-0000-4000-8000-000000000001'
  const TAB  = 'bbbbbbbb-0000-4000-8000-000000000001'

  /*
   * The contract is now simply "a clean tab becomes what the server says", because the
   * payload is fetched fresh (GET /api/tabs) rather than read out of an RSC payload that
   * Next replays from cache. Both earlier shapes of the staleness guard this replaces were
   * wrong: skipping the record ignored real server truth, and keeping only the delivery
   * counts DROPPED an item added and synced after the payload was read — leaving the tab
   * clean, so it never recovered and its next sync deleted the item server-side too.
   *
   * These pin adoption in both directions. Neither can catch someone re-wiring a cached
   * payload in as the source, which is the failure the fix actually removes.
   */
  it('adopts an item the local copy does not have', async () => {
    await putLocal({
      id: TAB, sync: 'clean',
      items: [{ id: ITEM, productId: null, name: 'Espresso', qty: 1, unitPrice: 2, deliveredQty: 1 }],
    })
    await hydrateTabs([serverTab({ id: TAB, tab_items: [
      serverItem({ id: ITEM, qty: 1, delivered_qty: 1 }),
      serverItem({ id: 'item-new', qty: 2, delivered_qty: 0, label: 'Cake' }),
    ] })])
    const t = (await getLocal(TAB))!
    expect(t.items.map(i => i.id)).toEqual([ITEM, 'item-new'])
  })

  it('drops an item the server no longer has', async () => {
    await putLocal({
      id: TAB, sync: 'clean',
      items: [
        { id: ITEM, productId: null, name: 'Espresso', qty: 1, unitPrice: 2, deliveredQty: 1 },
        { id: 'item-void', productId: null, name: 'Cake', qty: 1, unitPrice: 5, deliveredQty: 0 },
      ],
    })
    await hydrateTabs([serverTab({ id: TAB, tab_items: [serverItem({ id: ITEM, qty: 1, delivered_qty: 1 })] })])
    expect((await getLocal(TAB))!.items.map(i => i.id)).toEqual([ITEM])
  })

  it('adopts the server\'s delivery counts and the rest of the record', async () => {
    await putLocal({
      id: TAB, label: 'Old name', sync: 'clean',
      items: [{ id: ITEM, productId: null, name: 'Espresso', qty: 3, unitPrice: 2, deliveredQty: 3 }],
    })
    await hydrateTabs([serverTab({
      id: TAB, label: 'Renamed', note: 'window seat',
      tab_items: [serverItem({ id: ITEM, qty: 3, delivered_qty: 1 })],
    })])
    const t = (await getLocal(TAB))!
    expect(t.label).toBe('Renamed')
    expect(t.note).toBe('window seat')
    expect(t.items[0].deliveredQty).toBe(1)
  })

  it('never touches a DIRTY tab — those hold edits the server has not seen', async () => {
    await putLocal({
      id: TAB, label: 'Local edit', sync: 'dirty',
      items: [{ id: ITEM, productId: null, name: 'Espresso', qty: 3, unitPrice: 2, deliveredQty: 2 }],
    })
    await hydrateTabs([serverTab({ id: TAB, label: 'Server name', tab_items: [] })])
    const t = (await getLocal(TAB))!
    expect(t.label).toBe('Local edit')
    expect(t.items[0].deliveredQty).toBe(2)
  })

  it('stores openedAt in one canonical format', async () => {
    // listOpenLocal orders the board with localeCompare on openedAt, which ranks a mix of
    // '…Z' and '…+00:00' by punctuation rather than by time.
    await hydrateTabs([serverTab({ id: TAB, opened_at: pgIso('2026-08-27T07:00:00.000Z') })])
    expect((await getLocal(TAB))!.openedAt).toBe('2026-08-27T07:00:00.000Z')
  })
})

describe('applyPaidLines', () => {
  it('does not notify when there was nothing to write', async () => {
    const seen = vi.fn()
    const unsub = onTabsChange(seen)
    await applyPaidLines('cccccccc-0000-4000-8000-000000000009', [{ itemId: 'x', qty: 1 }], null)
    unsub()
    expect(seen).not.toHaveBeenCalled()
  })

  it('still notifies when it did write', async () => {
    const id = await openTab('T9')
    await addOrIncrement(id, { id: 'p1', name: 'Espresso', retail_price: 2 }, 2)
    const item = (await getLocal(id))!.items[0]
    // The real caller's shape: every mirror follows a beginAttempt with the sale's id.
    const S = crypto.randomUUID()
    await beginAttempt(id, { saleId: S, lines: [{ itemId: item.id, qty: 1 }], currency: 'usd' })
    const seen = vi.fn()
    const unsub = onTabsChange(seen)
    await applyPaidLines(id, [{ itemId: item.id, qty: 1 }], S)
    unsub()
    expect(seen).toHaveBeenCalled()
    expect((await getLocal(id))!.items[0].qty).toBe(1)
  })
})

/**
 * Round 19 M3: the mirror is at-most-once, keyed on a durable RECEIPT — deliberately not
 * on attempt-absence, because a cross-window Resolve can legitimately clear an attempt
 * whose slow POST later lands, and that late mirror must still settle (the R1 pin below).
 */
describe('applyPaidLines — the mirror receipt', () => {
  const seedTab = async () => {
    const id = await openTab('R')
    await addOrIncrement(id, { id: 'p1', name: 'Croissant', retail_price: 3 }, 5)
    const item = (await getLocal(id))!.items[0]
    return { id, item }
  }

  it('a duplicate mirror concludes nothing: the flow racing the custodian cannot double-draw', async () => {
    const { id, item } = await seedTab()
    const S = crypto.randomUUID()
    await beginAttempt(id, { saleId: S, lines: [{ itemId: item.id, qty: 2 }], currency: 'usd' })
    // First apply (the custodian won the race): draws 2 of 5 — the tab stays OPEN, so a
    // reverted receipt would let the second call REALLY settle again, not skip on row-closed.
    expect(await applyPaidLines(id, [{ itemId: item.id, qty: 2 }], S))
      .toEqual({ applied: true, closed: false })
    const t = (await getLocal(id))!
    expect(t.items[0].qty).toBe(3)
    expect(t.paymentAttempt).toBeFalsy()   // cleared in the same write that recorded the receipt
    // Second apply (the flow's own mirror, one IDB transaction later): a no-op with a name.
    expect(await applyPaidLines(id, [{ itemId: item.id, qty: 2 }], S))
      .toEqual({ applied: false, reason: 'already-applied' })
    expect((await getLocal(id))!.items[0].qty).toBe(3)   // drawn ONCE
  })

  it('R1 pin: a mirror arriving AFTER a Resolve cleared the attempt still settles', async () => {
    const { id, item } = await seedTab()
    const S = crypto.randomUUID()
    await beginAttempt(id, { saleId: S, lines: [{ itemId: item.id, qty: 2 }], currency: 'usd' })
    // Another window's Resolve: the probe truthfully read "not recorded" past the grace
    // window and cleared — then the slow POST landed and the flow mirrors anyway.
    await clearAttempt(id, S)
    expect(await applyPaidLines(id, [{ itemId: item.id, qty: 2 }], S))
      .toEqual({ applied: true, closed: false })         // the healing must survive
    expect((await getLocal(id))!.items[0].qty).toBe(3)
    expect(await applyPaidLines(id, [{ itemId: item.id, qty: 2 }], S))
      .toEqual({ applied: false, reason: 'already-applied' })   // …but at most once
  })

  it('a receipt survives ANY number of later payments — one stalled fetch outlives every bound (round 20 M1)', async () => {
    // The reviewer's executed counterexample, inverted into a pin: settle X, take nine
    // more payments on the same tab (each begin→mirror cycle clears its own attempt, so
    // nothing blocks them), then replay X — the shape a stalled fetch's late mirror
    // produces. Under the old slice(-8) the ninth receipt evicted X and the replay drew
    // the line down a second time; receipts now live as long as the row.
    const id = await openTab('R3')
    await addOrIncrement(id, { id: 'p1', name: 'Croissant', retail_price: 3 }, 20)
    const item = (await getLocal(id))!.items[0]
    const X = crypto.randomUUID()
    await beginAttempt(id, { saleId: X, lines: [{ itemId: item.id, qty: 2 }], currency: 'usd' })
    await applyPaidLines(id, [{ itemId: item.id, qty: 2 }], X)
    for (let i = 0; i < 9; i++) {
      const s = crypto.randomUUID()
      await beginAttempt(id, { saleId: s, lines: [{ itemId: item.id, qty: 1 }], currency: 'usd' })
      await applyPaidLines(id, [{ itemId: item.id, qty: 1 }], s)
    }
    expect((await getLocal(id))!.items[0].qty).toBe(9)   // 20 − 2 − 9, each drawn exactly once
    expect(await applyPaidLines(id, [{ itemId: item.id, qty: 2 }], X))
      .toEqual({ applied: false, reason: 'already-applied' })
    expect((await getLocal(id))!.items[0].qty).toBe(9)   // the replay drew NOTHING
  })

  it('a reconcile-adopt carries the receipt, so a late duplicate cannot draw from adopted truth', async () => {
    const { id, item } = await seedTab()
    const S = crypto.randomUUID()
    await beginAttempt(id, { saleId: S, lines: [{ itemId: item.id, qty: 2 }], currency: 'usd' })
    await applyPaidLines(id, [{ itemId: item.id, qty: 2 }], S)
    // The row syncs clean; a reconcile then adopts server truth (which already reflects
    // the payment: qty 3 on the server tab).
    const db = await getDB()
    await db.put('tabs', { ...(await getLocal(id))!, sync: 'clean' })
    const marks = await snapshotSyncMarks()
    await hydrateTabs([serverTab({
      id, tab_items: [serverItem({ id: item.id, qty: 3, label: 'Croissant' })],
    })], marks)
    expect((await getLocal(id))!.items[0].qty).toBe(3)
    // The stale duplicate (a very slow fetch resolving now) must NOT draw 3 down to 1.
    expect(await applyPaidLines(id, [{ itemId: item.id, qty: 2 }], S))
      .toEqual({ applied: false, reason: 'already-applied' })
    expect((await getLocal(id))!.items[0].qty).toBe(3)
  })
})

describe('moveItems — served units travel with the food', () => {
  it('carries the served count onto the target tab', async () => {
    const src = await openTab('Src')
    const tgt = await openTab('Tgt')
    await addOrIncrement(src, { id: 'p1', name: 'Croissant', retail_price: 3 }, 3)
    const item = (await getLocal(src))!.items[0]
    await stepDeliveredQty(src, item.id, +2)   // 2 of 3 served

    const r = await moveItems(src, tgt, [{ itemId: item.id, qty: 2 }])
    expect(r.ok).toBe(true)

    const s = (await getLocal(src))!
    const t = (await getLocal(tgt))!
    expect(s.items[0]).toMatchObject({ qty: 1, deliveredQty: 0 })   // the unserved one stayed
    expect(t.items[0]).toMatchObject({ qty: 2, deliveredQty: 2 })   // the served two moved
  })

  it('adds the moved served units to an existing target line', async () => {
    const src = await openTab('Src')
    const tgt = await openTab('Tgt')
    await addOrIncrement(src, { id: 'p1', name: 'Croissant', retail_price: 3 }, 2)
    await addOrIncrement(tgt, { id: 'p1', name: 'Croissant', retail_price: 3 }, 1)
    const srcItem = (await getLocal(src))!.items[0]
    const tgtItem = (await getLocal(tgt))!.items[0]
    await stepDeliveredQty(src, srcItem.id, +2)   // both served
    await stepDeliveredQty(tgt, tgtItem.id, +1)   // target's one served too

    await moveItems(src, tgt, [{ itemId: srcItem.id, qty: 2 }])

    const t = (await getLocal(tgt))!
    expect(t.items).toHaveLength(1)                                  // merged, not duplicated
    expect(t.items[0]).toMatchObject({ qty: 3, deliveredQty: 3 })    // 1 + 2 served
  })
})

/**
 * The ghost prune, which until now never executed under any test.
 *
 * vitest runs in the node environment, where `navigator` exists but `navigator.onLine` is
 * `undefined` — so hydrateTabs' `online` check was always false and the whole prune block
 * was skipped in every test in this file, including by the suite whose docstring claims to
 * cover hydrate's reconcile bugs. The two-strike rule is the code most able to strand a
 * ghost on the board or delete a live tab, and it had no coverage at all.
 */
describe('hydrateTabs — pruning ghosts', () => {
  // Distinct ids per test: pruneStrikes is module-level and outlives the store being cleared.
  beforeEach(() => { vi.stubGlobal('navigator', { onLine: true }) })
  afterEach(() => { vi.unstubAllGlobals() })

  it('spares a clean tab on its FIRST absence, and drops it on the second', async () => {
    const id = 'cccccccc-0000-4000-8000-00000000aa01'
    await putLocal({ id, sync: 'clean' })

    await hydrateTabs([])                       // absent once — could be a raced insert
    expect(await getLocal(id)).toBeTruthy()

    await hydrateTabs([])                       // absent twice — a real ghost
    expect(await getLocal(id)).toBeUndefined()
  })

  it('resets the strike when the tab reappears, so it is never dropped later', async () => {
    const id = 'cccccccc-0000-4000-8000-00000000aa02'
    await putLocal({ id, sync: 'clean' })

    await hydrateTabs([])                       // strike one
    await hydrateTabs([serverTab({ id })])      // back in the open set — strike cleared
    await hydrateTabs([])                       // strike one again, NOT two
    expect(await getLocal(id)).toBeTruthy()
  })

  it('never prunes a DIRTY tab, however often it is absent', async () => {
    const id = 'cccccccc-0000-4000-8000-00000000aa03'
    await putLocal({ id, sync: 'dirty' })
    await hydrateTabs([])
    await hydrateTabs([])
    expect(await getLocal(id)).toBeTruthy()     // unsynced edits are never discarded
  })

  it('prunes nothing at all while offline', async () => {
    vi.stubGlobal('navigator', { onLine: false })
    const id = 'cccccccc-0000-4000-8000-00000000aa04'
    await putLocal({ id, sync: 'clean' })
    await hydrateTabs([])
    await hydrateTabs([])
    expect(await getLocal(id)).toBeTruthy()     // an offline snapshot proves nothing
  })
})

/**
 * The sync-state writers follow mutate()'s rule too: a write that did not happen has
 * nothing to announce.
 *
 * markSyncedIfUnchanged / markSyncFailed / markSyncRetry / markClosedElsewhere all return
 * the row untouched when their `syncing` guard fails. patchSync used to put and notify()
 * anyway — an IndexedDB write plus a full board re-read (listOpenLocal + getLocal) per
 * no-op, which during a drain of N queued tabs is N spurious re-reads on the device least
 * able to afford them.
 */
describe('patchSync — no-op sync transitions', () => {
  it('does not notify when the guard refuses the transition', async () => {
    const id = await openTab('T-noop')          // starts `dirty`, not `syncing`
    const seen = vi.fn()
    const unsub = onTabsChange(seen)
    await markSyncedIfUnchanged(id, null, 'whenever')   // guard: sync !== 'syncing' → unchanged
    await markSyncFailed(id, 1, 'nope')                 // same
    unsub()
    expect(seen).not.toHaveBeenCalled()
    expect((await getLocal(id))!.sync).toBe('dirty')    // and nothing was written
  })

  it('still notifies when the transition does apply', async () => {
    const id = await openTab('T-real')
    await markSyncing(id)
    const seen = vi.fn()
    const unsub = onTabsChange(seen)
    await markSyncFailed(id, 1, 'boom')
    unsub()
    expect(seen).toHaveBeenCalled()
    expect((await getLocal(id))!.sync).toBe('failed')
  })
})

/** addOrIncrement was the last qty writer reading the stored value raw. */
describe('addOrIncrement onto a poisoned line', () => {
  it('repairs the qty instead of carrying NaN forward', async () => {
    const id = await openTab('T-poison')
    await addOrIncrement(id, { id: 'p1', name: 'Espresso', retail_price: 2 }, 1)
    // Poison the stored line the way a legacy row could be.
    const db = await getDB()
    const t = (await getLocal(id))!
    await db.put('tabs', { ...t, items: [{ ...t.items[0], qty: NaN }] })

    await addOrIncrement(id, { id: 'p1', name: 'Espresso', retail_price: 2 }, 2)
    expect((await getLocal(id))!.items[0].qty).toBe(2)   // num(NaN) + 2, not NaN + 2
  })
})

/**
 * The exit for the block-don't-drop refusal on a CLOSED tab: its bill is read-only and the
 * board's open list never shows it, so "void it and re-add it" was impossible to follow.
 * Reopening is safe exactly when the tab is failed — the closing payload was refused in
 * full, so no server sale exists for its checkout.
 */
/**
 * Round 16: the invariant lives in the STORE, not in one caller's safeParse. hydrateTabs
 * called directly (tests, any future caller) with a malformed row must still be unable to
 * plant NaN in IndexedDB.
 */
describe('hydrateTabs sanitizes at the boundary', () => {
  const TAB = 'ffffffff-0000-4000-8000-000000000001'

  it('a row with missing/garbage numbers lands as 0-qty/null-price, never NaN', async () => {
    // qty absent → Number(undefined) = NaN before the boundary existed.
    await hydrateTabs([serverTab({
      id: TAB,
      tab_items: [{ id: 'ffffffff-0000-4000-8000-0000000000aa', product_id: null, label: 'Broken',
        qty: undefined as unknown as number, unit_price_usd: NaN, delivered_qty: undefined as unknown as number,
        product: null }],
    })])
    const t = (await getLocal(TAB))!
    expect(t.items[0].qty).toBe(0)
    expect(t.items[0].deliveredQty).toBe(0)
    expect(t.items[0].unitPrice).toBeNull()
    expect(t.items.some(i => Number.isNaN(i.qty) || Number.isNaN(i.deliveredQty))).toBe(false)
  })
})

/**
 * Round 15 major #1 as a test: split-pay part of a tab, then check out the rest. The two
 * operations must carry DIFFERENT sale ids — reusing the split's id made record_sale's
 * on-conflict-do-nothing return early, closing the tab with zero sale lines and zero
 * ledger entries for the remaining items.
 */
describe('every item constructor runs the write boundary', () => {
  const TAB = 'dddddddd-2222-4000-8000-000000000001'

  it('addOrIncrement sanitizes the catalog row (a poisoned retail price cannot enter)', async () => {
    await putLocal({ id: TAB, items: [] })
    await addOrIncrement(TAB, { id: crypto.randomUUID(), name: 'Bad product', retail_price: NaN })
    const t = (await getLocal(TAB))!
    expect(t.items[0].unitPrice).toBeNull()
    expect(Number.isNaN(t.items[0].qty)).toBe(false)
  })

  it('addCustomItem sanitizes the form input', async () => {
    await putLocal({ id: TAB, items: [] })
    await addCustomItem(TAB, 'Custom', NaN)
    expect((await getLocal(TAB))!.items[0].unitPrice).toBeNull()
  })

  it('planMove sanitizes the line it mints on the TARGET tab', async () => {
    // Round 16: the append branch copied unitPrice raw, so a poisoned source line minted a
    // sync-refusing line on a previously clean tab its cashier never touched.
    const SRC = 'dddddddd-2222-4000-8000-000000000002'
    const ITEM = 'dddddddd-2222-4000-8000-00000000000a'
    await putLocal({ id: SRC, items: [{ id: ITEM, productId: null, name: 'Poison', qty: 2, unitPrice: NaN, deliveredQty: 0 }] })
    await putLocal({ id: TAB, items: [] })
    const r = await moveItems(SRC, TAB, [{ itemId: ITEM, qty: 1 }])
    expect(r.ok).toBe(true)
    expect((await getLocal(TAB))!.items[0].unitPrice).toBeNull()
  })

  it('sanitizeItem clamps served to qty at the boundary', async () => {
    await hydrateTabs([serverTab({
      id: TAB,
      tab_items: [{ id: 'dddddddd-2222-4000-8000-00000000000b', product_id: null, label: 'Over',
        qty: 2, unit_price_usd: 3, delivered_qty: 9, product: null }],
    })])
    expect((await getLocal(TAB))!.items[0].deliveredQty).toBe(2)
  })
})

describe('retryFailedTabs leaves closed bills to the strip', () => {
  const OPEN = 'dddddddd-1111-4000-8000-000000000001'
  const CLOSED = 'dddddddd-1111-4000-8000-000000000002'

  it('re-queues an open failed tab but not a closed one', async () => {
    // Round 15: the unfiltered retry flipped a closed+failed bill to dirty — off the strip,
    // ineligible for reopenLocal, and (offline) unreachable behind an all-clear board.
    await putLocal({ id: OPEN, status: 'open', sync: 'failed', lastError: 'x' })
    await putLocal({ id: CLOSED, status: 'closed', sync: 'failed', lastError: 'y',
      checkout: { currency: 'usd' }, closedAt: '2026-09-01T10:00:00.000Z' })
    const n = await retryFailedTabs()
    expect(n).toBe(1)
    expect((await getLocal(OPEN))!.sync).toBe('dirty')
    expect((await getLocal(CLOSED))!.sync).toBe('failed')
    expect((await getLocal(CLOSED))!.lastError).toBe('y')
  })
})

describe('split-then-checkout posts a real sale', () => {
  const TAB = 'abababab-0000-4000-8000-000000000001'
  const A = 'abababab-0000-4000-8000-00000000000a'
  const B = 'abababab-0000-4000-8000-00000000000b'

  it('the checkout mints its own id, distinct from the split sale, and the payload parses', async () => {
    await putLocal({
      id: TAB, status: 'open', sync: 'dirty',   // dirty — one served-tap is enough in real life
      items: [
        { id: A, productId: null, name: 'Latte', qty: 2, unitPrice: 5, deliveredQty: 0 },
        { id: B, productId: null, name: 'Cake',  qty: 1, unitPrice: 4, deliveredQty: 0 },
      ],
    })
    await beginAttempt(TAB, { saleId: 'e1e1e1e1-0000-4000-8000-000000000001', lines: [{ itemId: A, qty: 2 }], currency: 'usd' })
    await applyPaidLines(TAB, [{ itemId: A, qty: 2 }], 'e1e1e1e1-0000-4000-8000-000000000001', false)
    // The mirror really applied (a silent decline here would leave 2 items and this test
    // would drift into asserting nothing about the split — V6).
    expect((await getLocal(TAB))!.items).toHaveLength(1)
    await checkoutLocal(TAB, { currency: 'usd' })
    const t = (await getLocal(TAB))!
    expect(t.status).toBe('closed')
    expect(t.checkout?.saleId).toBeDefined()
    expect(t.checkout?.saleId).not.toBe('e1e1e1e1-0000-4000-8000-000000000001')
    const payload = buildPayload(t)
    expect(payload.checkout?.saleId).toBe(t.checkout?.saleId)
    const parsed = syncTabSchema.safeParse(payload)
    expect(parsed.error?.issues ?? []).toEqual([])
  })

  it('a legacy row (id on the tab, none in the checkout) still sends its old id', async () => {
    await putLocal({
      id: TAB, status: 'closed', sync: 'dirty', saleId: 'e2e2e2e2-0000-4000-8000-000000000002',
      closedAt: '2026-09-01T10:00:00.000Z',
      items: [{ id: A, productId: null, name: 'Latte', qty: 1, unitPrice: 5, deliveredQty: 0 }],
      checkout: { currency: 'usd' },   // written before checkout.saleId existed
    })
    expect(buildPayload((await getLocal(TAB))!).checkout?.saleId).toBe('e2e2e2e2-0000-4000-8000-000000000002')
  })
})

/**
 * Round 23 M6: the failed-exit split is ONE predicate, not three inline copies. The
 * unit case pins the mapping; the db case pins that the selector actually folds it
 * (a void+failed row is RETRYABLE — the copy that once drifted the other way emptied
 * the banner while the strip disowned the row).
 */
describe('failedExit — the one predicate', () => {
  it('maps every status to exactly one exit', () => {
    expect(failedExit({ status: 'closed' })).toBe('stuck')
    expect(failedExit({ status: 'open' })).toBe('retryable')
    expect(failedExit({ status: 'void' })).toBe('retryable')
  })

  it('countFailedByExit folds it: a void+failed row is retryable, not stuck', async () => {
    await putLocal({ id: 'f1f1f1f1-0000-4000-8000-000000000001', status: 'void', sync: 'failed', lastError: 'HTTP 400' })
    await putLocal({ id: 'f1f1f1f1-0000-4000-8000-000000000002', status: 'closed', sync: 'failed', closedAt: '2026-09-01T10:00:00.000Z', lastError: 'HTTP 400' })
    expect(await countFailedByExit()).toEqual({ retryable: 1, stuck: 1 })
  })
})

describe('reopenLocal', () => {
  const TAB = 'eeeeeeee-0000-4000-8000-000000000001'
  const closedFailed = () => putLocal({
    id: TAB, status: 'closed', sync: 'failed', closedAt: '2026-09-01T10:00:00.000Z',
    saleId: 'sale-x', lastError: 'This bill\'s tip or discount is out of range — reopen the tab to fix it.',
    checkout: { currency: 'usd' },
    items: [{ id: 'i1', productId: null, name: 'Bad line', qty: 1, unitPrice: NaN, deliveredQty: 0 }],
  })

  it('reopens a closed+failed tab: open, dirty, checkout and stale sale id discarded', async () => {
    await closedFailed()
    await reopenLocal(TAB)
    const t = (await getLocal(TAB))!
    expect(t.status).toBe('open')
    expect(t.sync).toBe('dirty')
    expect(t.checkout).toBeNull()
    expect(t.closedAt).toBeNull()
    expect(t.saleId).toBeNull()
    expect(t.items).toHaveLength(1)   // the bad line survives, now fixable on the board
  })

  it('declines anything that is not closed+failed', async () => {
    await putLocal({ id: TAB, status: 'closed', sync: 'clean', saleId: 'sale-x' })
    await reopenLocal(TAB)
    expect((await getLocal(TAB))!.status).toBe('closed')   // a real checkout stays closed
    await putLocal({ id: TAB, status: 'open', sync: 'failed' })
    await reopenLocal(TAB)
    expect((await getLocal(TAB))!.status).toBe('open')     // untouched, no checkout to discard
  })
})

/**
 * The compare-and-swap that replaced the reconcile lock.
 *
 * These are the two majors from round 11 written as unit tests — which the lock version could
 * not be, because its correctness lived in a Web Locks protocol across windows. The rule:
 * adopt a tab only if it was `clean` when the fetch started, is `clean` now, and its
 * `updatedAt` has not moved.
 */
describe('reconcileFromServer — the compare-and-swap', () => {
  const ITEM = 'dddddddd-0000-4000-8000-000000000001'
  const TAB  = 'dddddddd-0000-4000-8000-0000000000ff'

  const payload = (): ServerTab[] => [serverTab({
    id: TAB, label: 'From server',
    tab_items: [serverItem({ id: ITEM, qty: 1, delivered_qty: 0, label: 'Espresso' })],
  })]

  it('adopts a tab that was clean at snapshot time and never moved', async () => {
    await putLocal({ id: TAB, label: 'Local', sync: 'clean', items: [] })
    await reconcileFromServer(async () => payload())
    const t = (await getLocal(TAB))!
    expect(t.label).toBe('From server')
    expect(t.items).toHaveLength(1)
  })

  it('does NOT adopt a tab that was DIRTY when the fetch started, even though it is clean now', async () => {
    // Round 10's race: the drain syncs the tab mid-flight, so by apply time it looks clean and
    // the old code overwrote it with pre-sync server state — permanently, since it stayed
    // clean and never re-synced. `patchSync` does not bump updatedAt, so only the recorded
    // `sync` catches this.
    await putLocal({
      id: TAB, label: 'Local edit', sync: 'dirty', updatedAt: '2026-09-01T10:00:00.000Z',
      items: [{ id: 'local-only', productId: null, name: 'Cake', qty: 1, unitPrice: 5, deliveredQty: 0 }],
    })
    await reconcileFromServer(async () => {
      await markSyncing(TAB)
      await markSyncedIfUnchanged(TAB, null, '2026-09-01T10:00:00.000Z')   // drain lands mid-flight
      expect((await getLocal(TAB))!.sync).toBe('clean')
      return payload()
    })
    const t = (await getLocal(TAB))!
    expect(t.label).toBe('Local edit')
    expect(t.items.map(i => i.id)).toEqual(['local-only'])
  })

  it('does NOT adopt a tab a local write touched mid-flight', async () => {
    // Round 11's race: applyPaidLines/settleTab rewrites a CLEAN tab and leaves it clean,
    // bumping only updatedAt — invisible to the lock, caught by the recorded stamp.
    await putLocal({ id: TAB, label: 'Local', sync: 'clean', updatedAt: '2026-09-01T10:00:00.000Z', items: [] })
    await reconcileFromServer(async () => {
      const db = await getDB()
      const t = (await getLocal(TAB))!
      await db.put('tabs', { ...t, updatedAt: '2026-09-01T10:05:00.000Z' })   // mid-flight write
      return payload()
    })
    expect((await getLocal(TAB))!.label).toBe('Local')
  })

  it('does NOT let a second reconcile with stale marks overwrite the first', async () => {
    // Round 13's race: hydrate itself was the one writer invisible to the CAS — it preserved
    // updatedAt and stayed clean, so two overlapping reconciles (the boot effect re-runs on
    // every router.refresh()) both passed the check and applied in either order, letting the
    // staler payload win. An adopt now stamps a fresh updatedAt: first-applied wins.
    await putLocal({ id: TAB, label: 'Local', sync: 'clean', items: [] })
    const marks = await snapshotSyncMarks()   // both reconciles snapshot before either applies
    await hydrateTabs([serverTab({ id: TAB, label: 'Fresh payload' })], marks)
    await hydrateTabs([serverTab({ id: TAB, label: 'Stale payload' })], marks)
    expect((await getLocal(TAB))!.label).toBe('Fresh payload')
  })

  it('does NOT resurrect a tab DELETED since the snapshot', async () => {
    // Round 15: the gate keyed on the row's presence, so a tab pruned by another window
    // mid-flight looked "new on the server" and was adopted back — a ghost table on the
    // board that the deletion had just removed.
    await putLocal({ id: TAB, label: 'Doomed', sync: 'clean', items: [] })
    const marks = await snapshotSyncMarks()
    const db = await getDB()
    await db.delete('tabs', TAB)                    // another window's prune, mid-flight
    await hydrateTabs(payload(), marks)
    expect(await getLocal(TAB)).toBeUndefined()
  })

  it('adopts a tab the snapshot never saw — nothing local to lose', async () => {
    await reconcileFromServer(async () => payload())
    expect((await getLocal(TAB))!.label).toBe('From server')
  })

  it('skips the reconcile entirely when the fetch reports failure', async () => {
    await putLocal({ id: TAB, label: 'Local', sync: 'clean', items: [] })
    await reconcileFromServer(async () => null)
    expect((await getLocal(TAB))!.label).toBe('Local')
  })

  it('snapshots both the stamp and the sync state', async () => {
    const id = await openTab('T-mark')
    const marks = await snapshotSyncMarks()
    expect(marks.get(id)).toEqual({ updatedAt: (await getLocal(id))!.updatedAt, sync: 'dirty' })
  })
})

/** Dismiss is a view refresh, so it must notify even when this window had nothing to delete. */
describe('clearConflict', () => {
  it('notifies even when the row is already gone (another window dismissed it)', async () => {
    const seen = vi.fn()
    const unsub = onTabsChange(seen)
    await clearConflict('dddddddd-0000-4000-8000-0000000dead')   // no such row
    unsub()
    expect(seen).toHaveBeenCalled()
  })
})

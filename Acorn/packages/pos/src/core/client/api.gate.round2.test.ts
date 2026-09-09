/**
 * Round 2 (reviewer B) — the attempt gate through the api, against the REAL store.
 *
 * api.census.test.ts pins WHICH calls are gated, but it mocks `getLocal` to a hand-written
 * object — so the harness, not the store, decides the verdict (the invariants' own third
 * testing rule). Nothing has ever executed `api.tabs.* → gated() → attemptGate → getLocal
 * → IndexedDB` end to end, and the two questions the gate answers from ONE read
 * (attempt-held, and checkout's unsynced-edits) have never been asked of a real row at all.
 *
 * These run the whole path over fake-indexeddb with a fetch spy: the assertion is not only
 * the returned message but that NO REQUEST LEFT THE DEVICE.
 */
// @vitest-environment node
import 'fake-indexeddb/auto'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { getDB } from '../offline/db'
import {
  openTab, addOrIncrement, beginAttempt, clearAttempt, getLocal, ATTEMPT_EDIT_MSG,
} from '../offline/tabsStore'
import { api, GATED_TAB_MUTATORS } from './api'
import { UNSYNCED_LOCAL_MSG, GATE_FAIL_CLOSED_MSG } from './attemptGate'

const PRODUCT = '11111111-2222-4000-8000-000000000001'

const fetchMock = vi.fn(async () => new Response(
  JSON.stringify({ ok: true, saleId: 's', recorded: true }),
  { status: 200, headers: { 'Content-Type': 'application/json' } },
))

beforeEach(async () => {
  const db = await getDB()
  await db.clear('tabs')
  fetchMock.mockClear()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => vi.unstubAllGlobals())

/** The real call, with arguments the real caller would pass. */
async function call(name: string, tabId: string) {
  const t = api.tabs as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>
  const args: Record<string, unknown[]> = {
    update:     [tabId, { label: 'renamed' }],
    addItem:    [tabId, { productId: PRODUCT }],
    updateItem: [tabId, 'i1', { qty: 2 }],
    removeItem: [tabId, 'i1'],
    checkout:   [tabId, { currency: 'usd' }],
    reopen:     [tabId],
  }
  return t[name](...args[name])
}

describe('every gated api.tabs mutator, against a REAL attempt on a REAL row', () => {
  for (const name of GATED_TAB_MUTATORS) {
    it(`${name} is refused by the store's own attempt and never reaches the network`, async () => {
      const id = await openTab(`gate-${name}`)
      await addOrIncrement(id, { id: PRODUCT, name: 'Espresso', retail_price: 3 }, 2)
      const item = (await getLocal(id))!.items[0]
      const saleId = crypto.randomUUID()
      const began = await beginAttempt(id, { saleId, lines: [{ itemId: item.id, qty: 1 }], currency: 'usd' })
      expect(began.ok, 'the fixture really wrote an attempt').toBe(true)

      const res = await call(name, id)
      expect(res).toMatchObject({ ok: false, error: ATTEMPT_EDIT_MSG, gate: 'attempt' })
      expect(fetchMock, 'the request must never leave the device').not.toHaveBeenCalled()

      // And the exit works: once resolved, the SAME call goes out. (Without this the test
      // would pass against a gate that refuses unconditionally.) `checkout` also wants a
      // clean row — its second question, asserted on its own below.
      await clearAttempt(id, saleId)
      const db = await getDB()
      const row = (await db.get('tabs', id))!
      await db.put('tabs', { ...row, sync: 'clean' })
      await call(name, id)
      expect(fetchMock).toHaveBeenCalledTimes(1)
    })
  }

  it('payItems runs UNDER its own attempt, so a real attempt does NOT stop it', async () => {
    const id = await openTab('pay-under-attempt')
    await addOrIncrement(id, { id: PRODUCT, name: 'Espresso', retail_price: 3 }, 2)
    const item = (await getLocal(id))!.items[0]
    await beginAttempt(id, { saleId: crypto.randomUUID(), lines: [{ itemId: item.id, qty: 1 }], currency: 'usd' })
    await api.tabs.payItems(id, { lines: [{ tabItemId: item.id, qty: 1 }], currency: 'usd' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('a tab this device has never hydrated passes — the historical `local &&` behaviour', async () => {
    await api.tabs.update('00000000-0000-4000-8000-0000000000ff', { label: 'x' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

describe("checkout's SECOND question — unsynced local edits — off the same read", () => {
  it('refuses a dirty local row with the unsynced sentence, and sends nothing', async () => {
    const id = await openTab('dirty')                 // openTab leaves the row dirty
    await addOrIncrement(id, { id: PRODUCT, name: 'Espresso', retail_price: 3 }, 1)
    expect((await getLocal(id))!.sync).toBe('dirty')

    const res = await api.tabs.checkout(id, { currency: 'usd' })
    expect(res).toMatchObject({ ok: false, error: UNSYNCED_LOCAL_MSG, gate: 'unsynced' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('lets a CLEAN row through', async () => {
    const id = await openTab('clean')
    const db = await getDB()
    const row = (await db.get('tabs', id))!
    await db.put('tabs', { ...row, sync: 'clean' })

    const res = await api.tabs.checkout(id, { currency: 'usd' })
    expect(res).toMatchObject({ ok: true })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('the attempt wins over the sync answer: a dirty row under an attempt says ATTEMPT, not UNSYNCED', async () => {
    // Which sentence a cashier sees decides what they do next — Resolve, or wait for a
    // sync that the frozen row will never perform.
    const id = await openTab('dirty+attempt')
    await beginAttempt(id, { saleId: crypto.randomUUID(), lines: [], currency: 'usd' })
    const res = await api.tabs.checkout(id, { currency: 'usd' })
    expect(res).toMatchObject({ ok: false, error: ATTEMPT_EDIT_MSG, gate: 'attempt' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('the OTHER mutators do not ask the sync question — only checkout requires clean', async () => {
    const id = await openTab('dirty-but-editable')
    expect((await getLocal(id))!.sync).toBe('dirty')
    const res = await api.tabs.update(id, { label: 'renamed' })
    expect(res).toMatchObject({ ok: true })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

describe('the fail-closed race, through the api rather than the gate helper', () => {
  it('a store read that never resolves refuses at 8s with the unreadable verdict, and sends nothing', async () => {
    vi.useFakeTimers()
    try {
      const mod = await import('../offline/tabsStore')
      const spy = vi.spyOn(mod, 'getLocal').mockImplementation(() => new Promise(() => {}))
      const p = api.tabs.update('t-hang', { label: 'x' })
      await vi.advanceTimersByTimeAsync(8000)
      expect(await p).toMatchObject({ ok: false, error: GATE_FAIL_CLOSED_MSG, gate: 'unreadable' })
      expect(fetchMock).not.toHaveBeenCalled()
      spy.mockRestore()
    } finally {
      vi.useRealTimers()
    }
  })

  it('a store read that THROWS also fails closed — an unreadable copy proves nothing', async () => {
    const mod = await import('../offline/tabsStore')
    const spy = vi.spyOn(mod, 'getLocal').mockRejectedValue(new Error('InvalidStateError'))
    const res = await api.tabs.checkout('t-throw', { currency: 'usd' })
    expect(res).toMatchObject({ ok: false, error: GATE_FAIL_CLOSED_MSG, gate: 'unreadable' })
    expect(fetchMock).not.toHaveBeenCalled()
    spy.mockRestore()
  })
})

/**
 * The bill view's server-edit gate (round 23 M1) against the real in-memory store:
 * the gate's verdicts are what every api.tabs.* mutator branches on. The tap-path
 * property itself (a stale window's addItem refused) is browser-verified — the repo
 * has no component-test infrastructure; these pin the module.
 */
// @vitest-environment node
import 'fake-indexeddb/auto'
import { describe, it, expect, beforeEach } from 'vitest'
import { getDB } from '@/lib/features/pos/offline/db'
import { openTab, addOrIncrement, beginAttempt, clearAttempt, getLocal, ATTEMPT_EDIT_MSG } from '@/lib/features/pos/offline/tabsStore'
import { attemptGate } from './attemptGate'

beforeEach(async () => {
  const db = await getDB()
  await db.clear('tabs')
})

describe('attemptGate — device truth at tap time', () => {
  it('an attempt-held row refuses with the ONE shared sentence', async () => {
    const id = await openTab('G')
    await addOrIncrement(id, { id: 'p1', name: 'Croissant', retail_price: 3 }, 2)
    const item = (await getLocal(id))!.items[0]
    const S = crypto.randomUUID()
    await beginAttempt(id, { saleId: S, lines: [{ itemId: item.id, qty: 1 }], currency: 'usd' })
    const g = await attemptGate(id)
    expect(g).toEqual({ ok: false, message: ATTEMPT_EDIT_MSG })
  })

  it('a cleared attempt passes on the NEXT read — the fresh-read property, no stale state', async () => {
    const id = await openTab('G2')
    const S = crypto.randomUUID()
    await beginAttempt(id, { saleId: S, lines: [], currency: 'usd' })
    expect((await attemptGate(id)).ok).toBe(false)
    await clearAttempt(id, S)
    const g = await attemptGate(id)
    expect(g.ok).toBe(true)
    if (g.ok) expect(g.local?.id).toBe(id)   // the ROW comes back — checkout reads sync from it
  })

  it('a never-hydrated device (no row) passes, matching the historical local&& guard', async () => {
    const g = await attemptGate('00000000-0000-4000-8000-000000000000')
    expect(g).toEqual({ ok: true, local: undefined })
  })
})

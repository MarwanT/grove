/**
 * Round 2 (reviewer B) — the mirror's at-most-once token under pressure, and the
 * checkout instant that decides a drained sale's business day.
 *
 * tabsStore.db.test.ts proves the receipt works when the two mirrors run in sequence. The
 * shapes it does not run are the ones that actually happen on a till: the flow's mirror and
 * the custodian's 15s poll firing at the SAME time (two IndexedDB transactions opened
 * before either wrote), an over-drawn mirror, and a mirror whose saleId is null — the one
 * value for which there is no receipt to check.
 */
// @vitest-environment node
import 'fake-indexeddb/auto'
import { describe, it, expect, beforeEach } from 'vitest'
import { getDB } from './db'
import {
  openTab, addOrIncrement, getLocal, applyPaidLines, beginAttempt, checkoutLocal,
} from './tabsStore'
import { buildPayload } from './tabSync'

const PRODUCT = '11111111-2222-4000-8000-000000000001'

beforeEach(async () => {
  const db = await getDB()
  await db.clear('tabs')
})

async function tabWith(qty: number): Promise<{ id: string; itemId: string }> {
  const id = await openTab('mirror')
  await addOrIncrement(id, { id: PRODUCT, name: 'Espresso', retail_price: 3 }, qty)
  return { id, itemId: (await getLocal(id))!.items[0].id }
}

describe('the receipt under a real race, not a sequence', () => {
  it('two mirrors of the SAME sale started together draw the quantity exactly once', async () => {
    // The flow's own mirror and the custodian's replay, both in flight. IndexedDB serialises
    // overlapping readwrite transactions, so the second must see the first's receipt — this
    // asserts that the token is written in the SAME transaction as the draw, not after it.
    const { id, itemId } = await tabWith(4)
    const saleId = crypto.randomUUID()
    await beginAttempt(id, { saleId, lines: [{ itemId, qty: 2 }], currency: 'usd' })

    const [a, b] = await Promise.all([
      applyPaidLines(id, [{ itemId, qty: 2 }], saleId, false),
      applyPaidLines(id, [{ itemId, qty: 2 }], saleId, false),
    ])
    const applied = [a, b].filter(o => o.applied)
    expect(applied, 'exactly one of the two may draw').toHaveLength(1)
    expect([a, b].find(o => !o.applied)).toMatchObject({ applied: false, reason: 'already-applied' })
    expect((await getLocal(id))!.items[0].qty, '4 − 2, never 4 − 2 − 2').toBe(2)
    expect((await getLocal(id))!.paymentAttempt ?? null, 'and the lock is released').toBeNull()
  })

  it('three mirrors of the same sale, fired together, still draw once', async () => {
    const { id, itemId } = await tabWith(9)
    const saleId = crypto.randomUUID()
    const outs = await Promise.all([1, 2, 3].map(() => applyPaidLines(id, [{ itemId, qty: 3 }], saleId, false)))
    expect(outs.filter(o => o.applied)).toHaveLength(1)
    expect((await getLocal(id))!.items[0].qty).toBe(6)
  })

  it('two DIFFERENT sales fired together both draw — the token is per-sale, not a mutex', async () => {
    // The opposite error: a receipt check that keyed on "any mirror already ran" would make
    // the second split payment of a bill vanish locally and be resurrected by the next sync.
    const { id, itemId } = await tabWith(4)
    const outs = await Promise.all([
      applyPaidLines(id, [{ itemId, qty: 1 }], crypto.randomUUID(), false),
      applyPaidLines(id, [{ itemId, qty: 1 }], crypto.randomUUID(), false),
    ])
    expect(outs.every(o => o.applied)).toBe(true)
    expect((await getLocal(id))!.items[0].qty).toBe(2)
  })

  it('an over-drawn mirror clamps and drops the line rather than going negative', async () => {
    const { id, itemId } = await tabWith(2)
    const out = await applyPaidLines(id, [{ itemId, qty: 5 }], crypto.randomUUID(), true)
    expect(out).toMatchObject({ applied: true, closed: true })
    expect((await getLocal(id))!.items).toHaveLength(0)
    expect((await getLocal(id))!.status).toBe('closed')
  })

  // A mirror without a receipt is unrepresentable: `saleId` is `string`, not `string | null`
  // (round 2 S5) — the at-most-once token cannot be absent by construction.

  it('a mirror onto a row that is gone reports row-missing and writes nothing', async () => {
    const out = await applyPaidLines('00000000-0000-4000-8000-0000000000ee', [{ itemId: 'x', qty: 1 }], crypto.randomUUID(), false)
    expect(out).toEqual({ applied: false, reason: 'row-missing' })
  })
})

describe('the checkout instant a drained sale is filed under', () => {
  it('buildPayload sends the checkout\'s OWN occurredAt when it has one', async () => {
    const { id } = await tabWith(2)
    await checkoutLocal(id, { currency: 'usd', occurredAt: '2026-03-01T21:15:00.000Z' })
    expect(buildPayload((await getLocal(id))!).checkout?.occurredAt).toBe('2026-03-01T21:15:00.000Z')
  })

  it('and falls back to closedAt — the tap instant checkoutLocal stamped — when it does not', async () => {
    // A drain crossing midnight (or a day close) must file the sale on the day it was RUNG.
    // Falling through to undefined here would let record_sale default to now(), which in
    // explicit mode can be a different business day entirely.
    const { id } = await tabWith(2)
    await checkoutLocal(id, { currency: 'usd' })
    const t = (await getLocal(id))!
    expect(t.closedAt).toBeTruthy()
    expect(buildPayload(t).checkout?.occurredAt).toBe(t.closedAt)
  })

  it('an OPEN tab sends no checkout block at all, whatever it once held', async () => {
    const { id } = await tabWith(2)
    expect(buildPayload((await getLocal(id))!).checkout).toBeNull()
  })

  it('the checkout carries its OWN minted saleId, never the tab\'s last confirmed one', async () => {
    // The round-15 no-sale-recorded major: one field for two meanings. tabs.saleId is the
    // last SERVER-confirmed split; sending it as the checkout key makes record_sale's
    // on-conflict-do-nothing post nothing at all.
    const { id, itemId } = await tabWith(4)
    await applyPaidLines(id, [{ itemId, qty: 2 }], 'aaaaaaaa-1111-4000-8000-000000000001', false)
    await checkoutLocal(id, { currency: 'usd' })
    const t = (await getLocal(id))!
    const sent = buildPayload(t).checkout?.saleId
    expect(sent).toBeTruthy()
    expect(sent).not.toBe('aaaaaaaa-1111-4000-8000-000000000001')
    expect(sent).toBe(t.checkout?.saleId)
  })
})

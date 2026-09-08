/**
 * The orders service's verdict mappings and count contracts — the TS half of the
 * round-23 lifecycle work. The SQL guards themselves (the raises, the locks, the
 * posted-quantity key) have no vitest-reachable detector: their executable pins are
 * the dev-DB psql proofs in the round-23 plan; these tests pin every mapping and
 * refusal the client relies on, each red on its own revert.
 */
import { describe, it, expect } from 'vitest'
import { updateDemandOrder, deleteDemandOrder, markItemsMissing, unmarkItemsMissing, OrderDemandServiceError } from './service'
import { updateDemandOrderSchema } from './schema'

/**
 * Fake keyed by RPC NAME — updateDemandOrder can make two rpc calls in one invocation
 * (replace_order_items then update_order_lifecycle), and the count RPCs return
 * NUMBERS (a string here would make the count contract tests vacuous).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function fakeSb(cfg: Record<string, { data?: unknown; error?: { message: string; code?: string } }>): any {
  return {
    rpc: async (name: string) => {
      const r = cfg[name]
      if (!r) return { data: null, error: null }
      return { data: r.data ?? null, error: r.error ?? null }
    },
  }
}

const err = async (p: Promise<unknown>): Promise<OrderDemandServiceError> => {
  try { await p } catch (e) { return e as OrderDemandServiceError }
  throw new Error('expected an OrderDemandServiceError')
}

describe('updateDemandOrder — lifecycle verdicts become 404/409, not 500s', () => {
  // Vacuity trap 1: drive lifecycle inputs WITHOUT items, so the error can only come
  // from update_order_lifecycle — a test with items could go red off replace_order_items
  // while the mapping stays unimplemented.
  const raise = (message: string) => fakeSb({ update_order_lifecycle: { error: { message, code: 'P0001' } } })

  it('ORDER_NOT_FOUND → 404', async () => {
    const e = await err(updateDemandOrder(raise('ORDER_NOT_FOUND'), 'o1', { cancelled: true }))
    expect(e.status).toBe(404)
  })
  it('ORDER_DELIVERED (cancel-after-deliver) → 409 with cashier copy', async () => {
    const e = await err(updateDemandOrder(raise('ORDER_DELIVERED'), 'o1', { cancelled: true }))
    expect(e.status).toBe(409)
    expect(e.message).toContain('already delivered')
  })
  it('ORDER_CANCELLED (deliver-after-cancel) → 409', async () => {
    const e = await err(updateDemandOrder(raise('ORDER_CANCELLED'), 'o1', { delivered: true }))
    expect(e.status).toBe(409)
    expect(e.message).toContain('cancelled')
  })
  it('ORDER_HANDED_OVER (undo-delivery after a real handover) → 409', async () => {
    const e = await err(updateDemandOrder(raise('ORDER_HANDED_OVER'), 'o1', { delivered: false }))
    expect(e.status).toBe(409)
    expect(e.message).toContain('handed over')
  })
  it('an unknown P0001 stays 500 — only the named verdicts are client contracts', async () => {
    expect((await err(updateDemandOrder(raise('SOME_FUTURE_GUARD'), 'o1', { delivered: true }))).status).toBe(500)
  })
  it('a clean lifecycle call resolves', async () => {
    await expect(updateDemandOrder(fakeSb({}), 'o1', { cancelled: true })).resolves.toBeUndefined()
  })
})

describe('the missing/unmissing count contract (round 22 m3)', () => {
  const lines = { lines: [{ orderItemId: '11111111-2222-4000-8000-00000000000a', qty: 2 }, { orderItemId: '11111111-2222-4000-8000-00000000000b', qty: 1 }] }

  // Vacuity trap 2: the shortfall test is PAIRED with a count-equal success twin —
  // alone it would pass under a service that always throws.
  it('a count shortfall (stale re-minted line ids) → 409 reload, never ok', async () => {
    const e = await err(markItemsMissing(fakeSb({ mark_order_items_missing: { data: 1 } }), 'o1', lines))
    expect(e.status).toBe(409)
    expect(e.message).toContain('changed on another device')
  })
  it('a full match resolves with the count', async () => {
    await expect(markItemsMissing(fakeSb({ mark_order_items_missing: { data: 2 } }), 'o1', lines))
      .resolves.toEqual({ marked: 2 })
  })
  it('the unmark mirror carries the same contract both ways', async () => {
    expect((await err(unmarkItemsMissing(fakeSb({ unmark_order_items_missing: { data: 0 } }), 'o1', lines))).status).toBe(409)
    await expect(unmarkItemsMissing(fakeSb({ unmark_order_items_missing: { data: 2 } }), 'o1', lines))
      .resolves.toEqual({ marked: 2 })
  })
})

describe('deleteDemandOrder — the locked RPC verdicts', () => {
  it('ORDER_HANDED_OVER → 409 steering to cancel', async () => {
    const e = await err(deleteDemandOrder(fakeSb({ delete_demand_order: { error: { message: 'ORDER_HANDED_OVER', code: 'P0001' } } }), 'o1'))
    expect(e.status).toBe(409)
    expect(e.message).toContain('Cancel it instead')
  })
  it('ORDER_NOT_FOUND → 404; a clean delete resolves', async () => {
    expect((await err(deleteDemandOrder(fakeSb({ delete_demand_order: { error: { message: 'ORDER_NOT_FOUND', code: 'P0001' } } }), 'o1'))).status).toBe(404)
    await expect(deleteDemandOrder(fakeSb({}), 'o1')).resolves.toBeUndefined()
  })
})

describe('updateDemandOrderSchema — one lifecycle flag per call', () => {
  // Vacuity trap 3: assert the refusal AND that each single flag still parses —
  // a refine(() => false) would pass a lone failure assertion.
  it('delivered+cancelled together is refused; each alone parses', () => {
    expect(updateDemandOrderSchema.safeParse({ delivered: true, cancelled: true }).success).toBe(false)
    expect(updateDemandOrderSchema.safeParse({ delivered: false, cancelled: true }).success).toBe(false)
    expect(updateDemandOrderSchema.safeParse({ delivered: true }).success).toBe(true)
    expect(updateDemandOrderSchema.safeParse({ cancelled: false }).success).toBe(true)
  })
})

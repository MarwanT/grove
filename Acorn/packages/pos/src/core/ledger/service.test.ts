/**
 * recordSale's failure partition — the server half of the outbox's wedge fix, and the
 * revert-detector for it: the offline drain suite mocks fetch and can never see this
 * mapping, so the end-to-end chain is pinned in three separate links — HERE (rpc error
 * → HTTP status), classify.test.ts (409→fail, 500→retry), and the drain suite
 * (fail→skip vs retry→break). No single test spans the chain; each link turns red on
 * its own revert.
 */
import { describe, it, expect } from 'vitest'
import { recordSale, LedgerServiceError } from './service'

/**
 * Minimal supabase fake: every `.from()` chain is awaitable as `{ data: [], error: null }`
 * (satisfies loadCostContext's six queries), and `.rpc()` returns the configured
 * PostgREST error — `{ message, code }`, the exact shape a Postgres error produces.
 * NOTE the tabs service fake omits `code`; this mapping keys on it, so this fake must not.
 */
function fakeSb(rpcError: { message: string; code?: string } | null) {
  const chain = () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const c: any = {}
    for (const m of ['select', 'eq', 'is', 'not', 'gte', 'order', 'limit']) c[m] = () => c
    c.maybeSingle = async () => ({ data: null, error: null })
    c.then = (resolve: (v: unknown) => void) => resolve({ data: [], error: null })
    return c
  }
  return {
    from: () => chain(),
    rpc: async () => rpcError ? { data: null, error: rpcError } : { data: 'sale-id', error: null },
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any
}

const input = { currency: 'usd' as const, lines: [{ productId: '11111111-2222-4000-8000-000000000001', qty: 1, unitPrice: 5 }] }

const err = async (p: Promise<unknown>): Promise<LedgerServiceError> => {
  try { await p } catch (e) { return e as LedgerServiceError }
  throw new Error('expected a LedgerServiceError')
}

describe('recordSale — deterministic refusals become 4xx (the drain poisons and drains on)', () => {
  it('a missing referenced row (23503 — the deleted-product offline killer) → 409', async () => {
    const e = await err(recordSale(fakeSb({ message: 'violates foreign key constraint "sale_lines_product_id_fkey"', code: '23503' }), input))
    expect(e.status).toBe(409)
    expect(e.message).toContain('no longer exists')
  })

  it('constraint/cast refusals (23514, 22P02) → 400 with neutral wording', async () => {
    for (const code of ['23514', '23502', '22P02', '22007', '22008']) {
      const e = await err(recordSale(fakeSb({ message: 'x', code }), input))
      expect(e.status).toBe(400)
      expect(e.message).toContain("can't be recorded")
    }
  })

  it('P0001 is a verdict ONLY for the named messages — any other raise stays 500', async () => {
    // P0001 is the SQLSTATE of every `raise exception`; keying on code alone would
    // silently turn a future guard into a poisoned queue row.
    expect((await err(recordSale(fakeSb({ message: 'SALE_SUPERSEDED', code: 'P0001' }), input))).status).toBe(409)
    expect((await err(recordSale(fakeSb({ message: 'SOME_FUTURE_GUARD', code: 'P0001' }), input))).status).toBe(500)
  })

  it('the handover lifecycle verdicts: ORDER_CANCELLED and ORDER_DELIVERED → 409', async () => {
    // Round 22 m1 + round 23 M3: a Cancel or a Mark-delivered on another device beats
    // a stale handover; the demand screen shows the copy and refreshes.
    const cancelled = await err(recordSale(fakeSb({ message: 'ORDER_CANCELLED', code: 'P0001' }), input))
    expect(cancelled.status).toBe(409)
    expect(cancelled.message).toContain('cancelled')
    const delivered = await err(recordSale(fakeSb({ message: 'ORDER_DELIVERED', code: 'P0001' }), input))
    expect(delivered.status).toBe(409)
    expect(delivered.message).toContain('delivered')
  })

  it('ORDER_NOT_FOUND → 404 — DEFENSE-IN-DEPTH, unreachable today (round 23 m1)', async () => {
    // The DB cannot currently produce this shape: a fresh handover against a deleted
    // order dies at the sales.order_id FK (23503) before the raise runs, and a replay
    // returns at the verdict. This pins the mapping's future-proofing, knowingly.
    expect((await err(recordSale(fakeSb({ message: 'ORDER_NOT_FOUND', code: 'P0001' }), input))).status).toBe(404)
  })
})

describe('recordSale — transients stay 500 (the drain backs off; poisoning them is data loss)', () => {
  it.each([
    ['PGRST202', 'schema cache'], ['42501', 'permission denied'],
    ['40001', 'serialization failure'], ['40P01', 'deadlock detected'],
    ['57014', 'canceling statement'], ['53300', 'too many connections'],
  ])('code %s → 500', async (code, message) => {
    expect((await err(recordSale(fakeSb({ message, code }), input))).status).toBe(500)
  })

  it('a code-less error (network shape) → 500', async () => {
    expect((await err(recordSale(fakeSb({ message: 'TypeError: fetch failed' }), input))).status).toBe(500)
  })
})

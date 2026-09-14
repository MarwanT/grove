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
import { zeroCostPort } from '../products/costPort'

const ports = { cost: zeroCostPort }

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
    const e = await err(recordSale(fakeSb({ message: 'violates foreign key constraint "sale_lines_product_id_fkey"', code: '23503' }), input, ports))
    expect(e.status).toBe(409)
    expect(e.message).toContain('no longer exists')
  })

  it('constraint/cast refusals (23514, 22P02) → 400 with neutral wording', async () => {
    for (const code of ['23514', '23502', '22P02', '22007', '22008']) {
      const e = await err(recordSale(fakeSb({ message: 'x', code }), input, ports))
      expect(e.status).toBe(400)
      expect(e.message).toContain("can't be recorded")
    }
  })

  it('P0001 is a verdict ONLY for the named messages — any other raise stays 500', async () => {
    // P0001 is the SQLSTATE of every `raise exception`; keying on code alone would
    // silently turn a future guard into a poisoned queue row.
    expect((await err(recordSale(fakeSb({ message: 'SALE_SUPERSEDED', code: 'P0001' }), input, ports))).status).toBe(409)
    expect((await err(recordSale(fakeSb({ message: 'SOME_FUTURE_GUARD', code: 'P0001' }), input, ports))).status).toBe(500)
  })


})

describe('recordSale — transients stay 500 (the drain backs off; poisoning them is data loss)', () => {
  it.each([
    ['PGRST202', 'schema cache'], ['42501', 'permission denied'],
    ['40001', 'serialization failure'], ['40P01', 'deadlock detected'],
    ['57014', 'canceling statement'], ['53300', 'too many connections'],
  ])('code %s → 500', async (code, message) => {
    expect((await err(recordSale(fakeSb({ message, code }), input, ports))).status).toBe(500)
  })

  it('a code-less error (network shape) → 500', async () => {
    expect((await err(recordSale(fakeSb({ message: 'TypeError: fetch failed' }), input, ports))).status).toBe(500)
  })
})

describe('recordSale — the LBP native amount is whole pounds', () => {
  it('rounds total × rate before it reaches record_sale (bite: drop Math.round in the service)', async () => {
    let sent: { amount_original?: number } | undefined
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sb: any = { from: () => ({}), rpc: async (_fn: string, args: { p_sale: { amount_original?: number } }) => { sent = args.p_sale; return { data: 'sale-id', error: null } } }
    // 1.11 × 90000 is 99900.00000000001 in floating point
    await recordSale(sb, { currency: 'lbp', usdLbpRate: 90000, lines: [{ productId: '11111111-2222-4000-8000-000000000001', qty: 1, unitPrice: 1.11 }] }, ports)
    expect(sent?.amount_original).toBe(99900)
    expect(Number.isInteger(sent?.amount_original)).toBe(true)
  })
})

/**
 * The service's ERROR MAPPING for the money RPCs — the one part of this file a TS test
 * can hold: PostgREST surfaces a `raise exception` as `error.message`, and the service
 * must translate the named verdicts into 409s the client's exits are built around (a
 * generic 500 would put a drain-retried checkout into endless retry instead of the
 * failed-on-closed → Reopen-to-fix exit). The SQL side of the verdict is proven by the
 * dev-DB psql sequence in the round-20 plan, not here — vitest has no Postgres.
 */
import { describe, it, expect } from 'vitest'
import { checkoutTab, payTabItems, TabServiceError } from './service'
import { zeroCostPort } from '../products/costPort'

const ports = { cost: zeroCostPort }

/** service.ts keeps SB module-private (SupabaseClient | any); the fake asserts through the same door. */
type SB = Parameters<typeof checkoutTab>[0]

/**
 * Minimal supabase fake: every `.from()` chain is awaitable as `{ data: [], error: null }`
 * (satisfies loadCostContext's list queries), `.maybeSingle()` answers per table, and
 * `.rpc()` returns the configured PostgREST error — the exact shape a `raise exception`
 * produces.
 */
function fakeSb(opts: {
  maybeSingle: (table: string) => { data: unknown; error: null }
  rpcError: string
}): SB {
  const chain = (table: string) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const c: any = {}
    for (const m of ['select', 'eq', 'is', 'not', 'gte', 'order', 'limit']) c[m] = () => c
    c.maybeSingle = async () => opts.maybeSingle(table)
    c.then = (resolve: (v: unknown) => void) => resolve({ data: [], error: null })
    return c
  }
  return {
    from: (t: string) => chain(t),
    rpc: async () => ({ data: null, error: { message: opts.rpcError } }),
  } as unknown as SB
}

const openTabRow = {
  status: 'open', sale_id: null,
  tab_items: [{ id: 'i1', product_id: null, label: 'Latte', qty: 2, unit_price_usd: 5, delivered_qty: 0, product: null }],
}

const err = async (p: Promise<unknown>): Promise<TabServiceError> => {
  try { await p } catch (e) { return e as TabServiceError }
  throw new Error('expected a TabServiceError')
}

describe('checkoutTab — RPC verdicts become 409s, not 500s', () => {
  it('SALE_SUPERSEDED (a reopen beat the stale retry) → 409 with the reopen message', async () => {
    const sb = fakeSb({ maybeSingle: () => ({ data: openTabRow, error: null }), rpcError: 'SALE_SUPERSEDED' })
    const e = await err(checkoutTab(sb, 't1', { currency: 'usd' }, ports))
    expect(e.status).toBe(409)
    expect(e.message).toContain('reopened')
  })

  it('TAB_CHANGED (in-lock revalidation refused) stays a 409', async () => {
    const sb = fakeSb({ maybeSingle: () => ({ data: openTabRow, error: null }), rpcError: 'TAB_CHANGED' })
    expect((await err(checkoutTab(sb, 't1', { currency: 'usd' }, ports))).status).toBe(409)
  })

  it('an unnamed RPC error stays a 500 — only the named verdicts are client contracts', async () => {
    const sb = fakeSb({ maybeSingle: () => ({ data: openTabRow, error: null }), rpcError: 'deadlock detected' })
    expect((await err(checkoutTab(sb, 't1', { currency: 'usd' }, ports))).status).toBe(500)
  })
})

describe('payTabItems — the same verdict, one layer up', () => {
  it('SALE_SUPERSEDED → 409 (the pre-check said not-recorded, the RPC guard fell through)', async () => {
    const sb = fakeSb({
      // sales replay pre-check: superseded rows are filtered, so "not recorded" → data null;
      // the tabs read then serves the open row.
      maybeSingle: (table) => table === 'sales' ? { data: null, error: null } : { data: openTabRow, error: null },
      rpcError: 'SALE_SUPERSEDED',
    })
    const e = await err(payTabItems(sb, 't1', {
      saleId: 'e1e1e1e1-0000-4000-8000-000000000001',
      currency: 'usd', lines: [{ tabItemId: 'i1', qty: 1 }],
    }, ports))
    expect(e.status).toBe(409)
    expect(e.message).toContain('reopened')
  })
})

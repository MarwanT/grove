/**
 * The census (invariants §7): every server-side tab mutation answers the device's attempt
 * gate, and the calls that must NOT are named with their reason. A ninth key on api.tabs
 * with no classification fails here with "classify it" — the contract is the list, not
 * the reviewer's memory.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('../offline/tabsStore', () => ({
  ATTEMPT_EDIT_MSG: 'ATTEMPT_HELD',
  getLocal: vi.fn(async () => ({ id: 't1', sync: 'dirty', paymentAttempt: { saleId: 's', status: 'pending' } })),
}))

import { api, GATED_TAB_MUTATORS, UNGATED_TAB_CALLS } from './api'

const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true, saleId: 's', recorded: true }), {
  status: 200, headers: { 'Content-Type': 'application/json' },
}))
beforeEach(() => { fetchMock.mockClear(); vi.stubGlobal('fetch', fetchMock) })
afterEach(() => vi.unstubAllGlobals())

const ARGS: Record<string, unknown[]> = {
  list: [], open: [{ label: 'T' }], update: ['t1', { label: 'x' }], addItem: ['t1', { productId: '11111111-2222-4000-8000-000000000001' }],
  updateItem: ['t1', 'i1', { qty: 2 }], removeItem: ['t1', 'i1'], checkout: ['t1', { currency: 'usd' }],
  payItems: ['t1', { saleId: 's', lines: [], currency: 'usd' }], payProbe: ['t1', 's'], reopen: ['t1'],
}

describe('api.tabs census', () => {
  it('classifies every call as gated or deliberately ungated — classify a new one', () => {
    const keys = Object.keys(api.tabs).sort()
    const classified = [...GATED_TAB_MUTATORS, ...Object.keys(UNGATED_TAB_CALLS)].sort()
    expect(keys, 'classify it: add the key to GATED_TAB_MUTATORS or UNGATED_TAB_CALLS').toEqual(classified)
  })

  for (const name of GATED_TAB_MUTATORS) {
    it(`${name} refuses with the one shared sentence while an attempt holds the row, and never reaches fetch`, async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const res = await (api.tabs as any)[name](...ARGS[name])
      expect(res).toMatchObject({ ok: false, error: 'ATTEMPT_HELD', gate: 'attempt' })
      expect(fetchMock).not.toHaveBeenCalled()
    })
  }

  it('payItems still reaches the server under an attempt — it runs UNDER its own attempt', async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (api.tabs as any).payItems(...ARGS.payItems)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('payProbe (the read-only Resolve half) is never gated', async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (api.tabs as any).payProbe(...ARGS.payProbe)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

/**
 * Round 2 (reviewer B) — runPayFlow's failure partition, as a BOUNDARY TABLE.
 *
 * payment.test.ts samples the partition (one 400, one unreadable 2xx, one no-answer). The
 * predicate is `status >= 400 && status < 500`, and every real 4xx a Worker deployment can
 * produce lands on the "clear the attempt" side — so the risk is not the sampled 400, it is
 * the statuses nobody listed: a 401 after a session expiry, a 409 from the RPC's own
 * verdicts, a 429 from an edge limiter, a 3xx, a 499/524 from Cloudflare, and the exact
 * boundaries 399/400/499/500. Clearing on the wrong side re-arms the fresh-id double
 * charge; keeping on the wrong side locks a table into Resolve for a charge that never was.
 *
 * Each row asserts BOTH halves of the truth: the outcome AND whether `clear` ran.
 */
import { describe, it, expect, vi } from 'vitest'
import { runPayFlow, runResolveFlow, type PayOutcome } from './payment'
import { RESOLVE_GRACE_MS } from '../offline/tabsStore'

const draft = { lines: [{ tabItemId: '11111111-2222-4000-8000-000000000001', qty: 1 }],
                currency: 'usd' as const, rate: '', discount: '', tip: '' }

function harness(pay: () => Promise<never | ReturnType<typeof Object>>) {
  const clear  = vi.fn(async () => {})
  const commit = vi.fn(async () => {})
  const begin  = vi.fn(async (a: unknown) => a)
  const mirror = vi.fn(async () => ({ applied: true as const, closed: false }))
  const onError = vi.fn()
  const busy: boolean[] = []
  return {
    clear, commit, begin, mirror, onError, busy,
    run: () => runPayFlow({
      draft, isOnline: () => true, setBusy: b => { busy.push(b) }, onError,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      begin: begin as any, commit, clear, pay: pay as any, mirror,
    }),
  }
}

const refuse = (status?: number) => async () => ({ ok: false as const, error: 'nope', status })

describe('the failure partition, every boundary', () => {
  // status → [outcome, the attempt was CLEARED]
  const table: [string, number | undefined, PayOutcome, boolean][] = [
    ['a 3xx that survived redirect-following', 302, 'ambiguous', false],
    ['399 — one below the boundary',           399, 'ambiguous', false],
    ['400 — the boundary itself',              400, 'failed',    true],
    ['401 after a session expiry',             401, 'failed',    true],
    ['403 from a role guard',                  403, 'failed',    true],
    ["409 — the RPC's own verdicts",           409, 'failed',    true],
    ['429 from an edge rate limiter',          429, 'failed',    true],
    ['499 — the top of the 4xx range',         499, 'failed',    true],
    ['500 — one above',                        500, 'ambiguous', false],
    ['502 from a gateway after the origin committed', 502, 'ambiguous', false],
    ['524 — Cloudflare origin timeout',        524, 'ambiguous', false],
    ['no status at all: the request never left', undefined, 'ambiguous', false],
  ]

  for (const [name, status, outcome, cleared] of table) {
    it(`${name} → ${outcome}${cleared ? ' (attempt cleared)' : ' (attempt STANDS)'}`, async () => {
      const h = harness(refuse(status))
      expect(await h.run()).toBe(outcome)
      expect(h.clear, cleared ? 'a server that ANSWERED no must release the lock'
                              : 'no parseable verdict means the charge may have committed').toHaveBeenCalledTimes(cleared ? 1 : 0)
      expect(h.commit, 'nothing is ever committed on a failure').not.toHaveBeenCalled()
      expect(h.mirror, 'and nothing is mirrored').not.toHaveBeenCalled()
      expect(h.onError).toHaveBeenCalledTimes(1)
      expect(h.busy, 'busy is released whichever way it went').toEqual([true, false])
    })
  }

  it('an UNREADABLE 2xx is on the ambiguous side, not the refusal side', async () => {
    // reqJson reports { ok:false, status:200 } when the body will not parse. The charge
    // committed and only the response died; a `< 500` predicate would clear it and invite a
    // fresh-id re-pay of money already taken.
    const h = harness(refuse(200))
    expect(await h.run()).toBe('ambiguous')
    expect(h.clear).not.toHaveBeenCalled()
  })

  it('the ambiguous message names Resolve — the only exit that does not re-charge', async () => {
    const h = harness(refuse(502))
    await h.run()
    expect(h.onError.mock.calls[0][0]).toMatch(/Resolve/)
  })
})

describe('the birth rule, and what a refusal to begin must NOT do', () => {
  it('offline mints nothing and never goes busy', async () => {
    const clear = vi.fn(async () => {}); const begin = vi.fn(); const pay = vi.fn()
    const busy: boolean[] = []
    const out = await runPayFlow({
      draft, isOnline: () => false, setBusy: b => { busy.push(b) }, onError: vi.fn(),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      begin: begin as any, commit: vi.fn(), clear, pay: pay as any,
      mirror: vi.fn(async () => ({ applied: true as const, closed: false })),
    })
    expect(out).toBe('offline')
    expect(begin).not.toHaveBeenCalled()
    expect(pay).not.toHaveBeenCalled()
    expect(busy).toEqual([])
  })

  for (const [reason, outcome] of [['exists', 'locked'], ['not-open', 'locked'], ['gone', 'locked']] as const) {
    it(`begin → '${reason}' never POSTs and never clears the EXISTING attempt`, async () => {
      // Clearing here would release a lock this flow does not own — the round-16 shape.
      const pay = vi.fn(); const clear = vi.fn(async () => {})
      const out = await runPayFlow({
        draft, isOnline: () => true, setBusy: vi.fn(), onError: vi.fn(),
        begin: async () => reason, commit: vi.fn(), clear,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        pay: pay as any, mirror: vi.fn(async () => ({ applied: true as const, closed: false })),
      })
      expect(out).toBe(outcome)
      expect(pay).not.toHaveBeenCalled()
      expect(clear).not.toHaveBeenCalled()
    })
  }

  it('each refusal gets its OWN sentence — three truths, not one', async () => {
    const said: string[] = []
    for (const reason of ['exists', 'not-open', 'gone'] as const) {
      await runPayFlow({
        draft, isOnline: () => true, setBusy: vi.fn(), onError: m => said.push(m),
        begin: async () => reason, commit: vi.fn(), clear: vi.fn(async () => {}),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        pay: (async () => ({ ok: true, data: {} })) as any,
        mirror: vi.fn(async () => ({ applied: true as const, closed: false })),
      })
    }
    expect(new Set(said).size, 'a bare null once claimed "unresolved payment" for all three').toBe(3)
  })
})

describe('the mirror is the last word, and its outcomes do not lie', () => {
  const ok = async () => ({ ok: true as const, data: { saleId: 's', tabClosed: true } })

  it("'already-applied' on a tab the server CLOSED still reports paid-closed", async () => {
    // The custodian mirrored in the gap. The payment is charged and reflected; reporting
    // 'paid-elsewhere' here would tell the cashier to go re-check a bill that is correct.
    const h = harness(ok)
    h.mirror.mockResolvedValue({ applied: false, reason: 'already-applied' } as never)
    expect(await h.run()).toBe('paid-closed')
    expect(h.onError).not.toHaveBeenCalled()
  })

  it("'row-missing' and 'row-closed' are surfaced, never silent", async () => {
    for (const reason of ['row-missing', 'row-closed'] as const) {
      const h = harness(ok)
      h.mirror.mockResolvedValue({ applied: false, reason } as never)
      expect(await h.run()).toBe('paid-elsewhere')
      expect(h.onError).toHaveBeenCalledTimes(1)
    }
  })

  it('a THROWING mirror leaves the attempt committed for the drain and says so', async () => {
    const h = harness(ok)
    h.mirror.mockRejectedValue(new Error('InvalidStateError'))
    expect(await h.run()).toBe('paid-deferred')
    expect(h.commit, 'committed BEFORE the mirror, so a crash between them is replayable').toHaveBeenCalledWith(expect.any(String), true)
    expect(h.clear, 'and never cleared — the mirror has not landed').not.toHaveBeenCalled()
    expect(h.busy).toEqual([true, false])
  })

  it('the mirror is handed the SERVER\'s close answer, not a local guess', async () => {
    const h = harness(async () => ({ ok: true as const, data: { saleId: 's', tabClosed: false } }))
    await h.run()
    expect(h.mirror).toHaveBeenCalledWith([{ itemId: draft.lines[0].tabItemId, qty: 1 }], expect.any(String), false)
  })
})

describe("Resolve's death rule at the grace boundary", () => {
  const base = (age: number) => ({
    attempt: { saleId: 's1', lines: [{ itemId: 'i1', qty: 1 }], at: new Date(1_000_000).toISOString() },
    now: () => 1_000_000 + age,
    setBusy: vi.fn(), onError: vi.fn(),
    commit: vi.fn(async () => {}), clear: vi.fn(async () => {}),
    mirror: vi.fn(async () => ({ applied: true as const, closed: false })),
  })

  it(`exactly at the grace window (${RESOLVE_GRACE_MS}ms) the attempt is cleared`, async () => {
    const d = { ...base(RESOLVE_GRACE_MS), probe: async () => ({ ok: true as const, data: { recorded: false } }) }
    expect(await runResolveFlow(d)).toBe('not-taken')
    expect(d.clear).toHaveBeenCalledTimes(1)
  })

  it('one millisecond earlier it is NOT — the POST can still be executing server-side', async () => {
    const d = { ...base(RESOLVE_GRACE_MS - 1), probe: async () => ({ ok: true as const, data: { recorded: false } }) }
    expect(await runResolveFlow(d)).toBe('too-early')
    expect(d.clear).not.toHaveBeenCalled()
  })

  it('a RECORDED answer is actionable at any age — even one millisecond old', async () => {
    const d = { ...base(1), probe: async () => ({ ok: true as const, data: { recorded: true, tabClosed: true } }) }
    expect(await runResolveFlow(d)).toBe('was-taken')
    expect(d.commit).toHaveBeenCalledWith('s1', true)
    expect(d.mirror).toHaveBeenCalledWith([{ itemId: 'i1', qty: 1 }], 's1', true)
    expect(d.clear, 'the mirror clears it in its own transaction — never twice').not.toHaveBeenCalled()
  })

  it('an unreachable probe changes nothing at all', async () => {
    const d = { ...base(RESOLVE_GRACE_MS * 10), probe: async () => ({ ok: false as const, error: 'offline' }) }
    expect(await runResolveFlow(d)).toBe('unreachable')
    expect(d.clear).not.toHaveBeenCalled()
    expect(d.commit).not.toHaveBeenCalled()
    expect(d.mirror).not.toHaveBeenCalled()
  })
})

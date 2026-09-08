import { describe, it, expect, vi } from 'vitest'
import { buildPayInput, buildCheckoutInput, runPayFlow, runResolveFlow, type PayDraft } from './payment'

const uid = () => crypto.randomUUID()
const draft = (over: Partial<PayDraft> = {}): PayDraft => ({
  lines: [{ tabItemId: uid(), qty: 1 }], currency: 'usd', rate: '', discount: '', tip: '', ...over,
})

describe('buildPayInput — validation is the pay schema, dry-run', () => {
  it('sanitizes text fields and passes a healthy draft', () => {
    const r = buildPayInput(draft({ discount: '3', tip: '5' }))
    expect(r).toMatchObject({ ok: true, body: { discountUsd: 3, tipUsd: 5 } })
  })

  it('refuses an LBP payment with no usable rate, and a far-too-large one', () => {
    expect(buildPayInput(draft({ currency: 'lbp' }))).toMatchObject({ ok: false, message: expect.stringContaining('Enter the USD→LBP rate') })
    expect(buildPayInput(draft({ currency: 'lbp', rate: '2000000000' }))).toMatchObject({ ok: false, message: expect.stringContaining('far too large') })
  })

  it('refuses the LBP-in-USD tip typo with the toggle hint — a schema bound, not a hand-copy', () => {
    expect(buildPayInput(draft({ tip: '9000000' }))).toMatchObject({ ok: false, message: expect.stringContaining('switch the currency toggle') })
  })

  it('refuses an empty selection', () => {
    expect(buildPayInput(draft({ lines: [] }))).toMatchObject({ ok: false, message: expect.stringContaining('Pick at least one item') })
  })
})

describe('buildCheckoutInput — same rule for the bill view\'s close', () => {
  it('passes a healthy checkout and refuses the same typos as the pay path', () => {
    expect(buildCheckoutInput({ currency: 'usd', rate: '', discount: '2', tip: '1' }))
      .toMatchObject({ ok: true, body: { discountUsd: 2, tipUsd: 1 } })
    expect(buildCheckoutInput({ currency: 'lbp', rate: '', discount: '', tip: '' }))
      .toMatchObject({ ok: false, message: expect.stringContaining('Enter the USD→LBP rate') })
    expect(buildCheckoutInput({ currency: 'usd', rate: '', discount: '', tip: '9000000' }))
      .toMatchObject({ ok: false, message: expect.stringContaining('switch the currency toggle') })
  })
})

describe('runPayFlow — durable attempts', () => {
  const harness = () => {
    const events: string[] = []
    const attempts: Record<string, string> = {}   // saleId → state, the fake durable store
    return {
      events, attempts,
      deps: (over: object = {}) => ({
        draft: draft(),
        isOnline: () => true,
        setBusy: (b: boolean) => { events.push(`busy:${b}`) },
        onError: (m: string) => { events.push(`error:${m.slice(0, 64)}`) },
        begin: vi.fn(async (a: { saleId: string }) => {
          // Mirrors beginAttempt's real contract: a discriminated refusal, not null.
          if (Object.keys(attempts).length > 0) return 'exists' as const
          attempts[a.saleId] = 'pending'; events.push('begin'); return a
        }),
        commit: vi.fn(async (saleId: string) => { attempts[saleId] = 'committed'; events.push('commit') }),
        clear: vi.fn(async (saleId: string) => { delete attempts[saleId]; events.push('clear') }),
        pay: vi.fn(async (body: { saleId: string }) => {
          events.push(`pay:${body.saleId.slice(0, 4)}`)
          return { ok: true as const, data: { saleId: body.saleId, tabClosed: false } }
        }),
        mirror: vi.fn(async (lines: unknown, saleId: string) => {
          delete attempts[saleId]; events.push('mirror'); return { applied: true as const, closed: false }
        }),
        ...over,
      }),
    }
  }

  it('the happy path: begin → pay → commit → mirror, busy spanning POST and mirror alike', async () => {
    const h = harness()
    const out = await runPayFlow(h.deps())
    expect(out).toBe('paid')
    expect(h.events.filter(e => !e.startsWith('pay:'))).toEqual(['begin', 'busy:true', 'commit', 'mirror', 'busy:false'])
    expect(h.attempts).toEqual({})
  })

  it('asserts the MIRROR PLUMBING: same lines and saleId the server was given, serverClosed from its answer', async () => {
    // Round 16, bite-checked gap: nothing asserted what runPayFlow passes the mirror, so
    // nulling the plumbing left every test green.
    const h = harness()
    let paidId = ''
    const deps = h.deps({
      pay: vi.fn(async (body: { saleId: string }) => { paidId = body.saleId; return { ok: true as const, data: { saleId: body.saleId, tabClosed: true } } }),
      mirror: vi.fn(async (lines: { itemId: string; qty: number }[], saleId: string, serverClosed: boolean) => {
        expect(saleId).toBe(paidId)
        expect(lines).toHaveLength(1)
        expect(lines[0].qty).toBe(1)
        expect(serverClosed).toBe(true)
        delete h.attempts[saleId]
        return { applied: true as const, closed: true }
      }),
    })
    expect(await runPayFlow(deps)).toBe('paid-closed')
    expect(deps.mirror).toHaveBeenCalledTimes(1)
  })

  it('a definite 4xx CLEARS the attempt (the charge did not happen)', async () => {
    const h = harness()
    const out = await runPayFlow(h.deps({ pay: vi.fn(async () => ({ ok: false as const, error: 'Paying more than is on the tab.', status: 409 })) }))
    expect(out).toBe('failed')
    expect(h.attempts).toEqual({})
  })

  it('an UNREADABLE 2xx is ambiguous, never a refusal — the charge committed, only the body died', async () => {
    // Round 18 M3: the client truthfully reports a success response with an unparseable
    // body as { ok:false, status:200 }; the old `status < 500` predicate cleared the
    // attempt as a definite refusal for a payment that had been TAKEN, and "Could not
    // take the payment" invited a fresh-id re-pay. Only a true 4xx clears.
    const h = harness()
    const out = await runPayFlow(h.deps({ pay: vi.fn(async () => ({ ok: false as const, error: 'HTTP 200', status: 200 })) }))
    expect(out).toBe('ambiguous')
    expect(Object.values(h.attempts)).toEqual(['pending'])
  })

  it('no answer (or a 5xx) leaves the attempt PENDING — the outcome is unknowable here', async () => {
    // The old ref cleared or reused its key on a heuristic; the attempt just... stays,
    // durable, and the panels lock into Resolve. Nothing can mint a new id past begin().
    const h = harness()
    const out = await runPayFlow(h.deps({ pay: vi.fn(async () => ({ ok: false as const, error: 'Failed to fetch' })) }))
    expect(out).toBe('ambiguous')
    expect(Object.values(h.attempts)).toEqual(['pending'])
    const second = await runPayFlow(h.deps())
    expect(second).toBe('locked')   // begin declines while one exists
  })

  it('a mirror failure returns paid-deferred with the attempt durably COMMITTED for the drain', async () => {
    const h = harness()
    const out = await runPayFlow(h.deps({ mirror: vi.fn(async () => { throw new Error('idb') }) }))
    expect(out).toBe('paid-deferred')
    expect(Object.values(h.attempts)).toEqual(['committed'])
  })

  it('a mirror that could not apply (row closed elsewhere) surfaces, never silent', async () => {
    const h = harness()
    const out = await runPayFlow(h.deps({
      mirror: vi.fn(async (_l: unknown, saleId: string) => { delete h.attempts[saleId]; return { applied: false as const, reason: 'row-closed' as const } }),
    }))
    expect(out).toBe('paid-elsewhere')
    expect(h.events.join()).toContain('closed in another window')
  })

  it("a mirror the custodian already applied ('already-applied') is a SUCCESS, not an alarm", async () => {
    // Round 19 M3: the custodian's poll can win the commit→mirror gap; the store's receipt
    // then makes the flow's own mirror a no-op. Reverted, this falls into the
    // 'paid-elsewhere' branch and tells the cashier the table closed in another window.
    const h = harness()
    const out = await runPayFlow(h.deps({
      pay: vi.fn(async (body: { saleId: string }) => ({ ok: true as const, data: { saleId: body.saleId, tabClosed: true } })),
      mirror: vi.fn(async () => ({ applied: false as const, reason: 'already-applied' as const })),
    }))
    expect(out).toBe('paid-closed')   // tabClosed from the server's answer decides the variant
    expect(h.events.join()).not.toContain('error')
  })

  it('OFFLINE mints nothing — a request that never left cannot be ambiguous', async () => {
    // Round 17 m3: an offline Pay durably locked the tab into "may have been taken" for a
    // POST that provably never reached the server, and only one surface guarded it.
    const h = harness()
    const out = await runPayFlow(h.deps({ isOnline: () => false }))
    expect(out).toBe('offline')
    expect(h.attempts).toEqual({})
    expect(h.events.filter(e => e.startsWith('busy') || e === 'begin')).toEqual([])
  })

  it('an invalid draft touches nothing durable and never goes busy', async () => {
    const h = harness()
    const out = await runPayFlow(h.deps({ draft: draft({ lines: [] }) }))
    expect(out).toBe('invalid')
    expect(h.attempts).toEqual({})
    expect(h.events.filter(e => e.startsWith('busy'))).toEqual([])
  })
})

describe('runResolveFlow — the truth without the charge', () => {
  const OLD_ENOUGH = new Date(Date.now() - 60_000).toISOString()
  const attempt = { saleId: crypto.randomUUID(), lines: [{ itemId: crypto.randomUUID(), qty: 2 }], at: OLD_ENOUGH }
  const base = (over: object = {}) => ({
    attempt,
    setBusy: () => {},
    onError: vi.fn(),
    probe: vi.fn(async () => ({ ok: true as const, data: { recorded: true, tabClosed: false } })),
    commit: vi.fn(async () => {}),
    clear: vi.fn(async () => {}),
    mirror: vi.fn(async () => ({ applied: true as const, closed: false })),
    ...over,
  })

  it('recorded → commit + mirror with the attempt\'s own lines: the payment finishes late', async () => {
    const d = base()
    expect(await runResolveFlow(d)).toBe('was-taken')
    expect(d.commit).toHaveBeenCalledWith(attempt.saleId, false)
    expect(d.mirror).toHaveBeenCalledWith(attempt.lines, attempt.saleId, false)
    expect(d.clear).not.toHaveBeenCalled()   // the mirror owns the clear
  })

  it('not recorded → clear, no mirror: nothing ever happened', async () => {
    const d = base({ probe: vi.fn(async () => ({ ok: true as const, data: { recorded: false } })) })
    expect(await runResolveFlow(d)).toBe('not-taken')
    expect(d.clear).toHaveBeenCalledWith(attempt.saleId)
    expect(d.mirror).not.toHaveBeenCalled()
  })

  it('a YOUNG not-recorded never clears — the original POST may still be executing', async () => {
    // Round 17 m4: Cloudflare Workers keep running after a client disconnect, so a fast
    // probe can read "not recorded" moments before the charge lands; clearing then re-arms
    // the fresh-id double charge. The grace window is the death rule.
    const young = { ...attempt, at: new Date(Date.now() - 5_000).toISOString() }
    const d = base({ attempt: young, probe: vi.fn(async () => ({ ok: true as const, data: { recorded: false } })) })
    expect(await runResolveFlow(d)).toBe('too-early')
    expect(d.clear).not.toHaveBeenCalled()
    expect(d.onError).toHaveBeenCalledWith(expect.stringContaining('Too soon'))
    // Past the window, the same answer is final.
    const old = { ...attempt, at: new Date(Date.now() - 31_000).toISOString() }
    const d2 = base({ attempt: old, probe: vi.fn(async () => ({ ok: true as const, data: { recorded: false } })) })
    expect(await runResolveFlow(d2)).toBe('not-taken')
    expect(d2.clear).toHaveBeenCalled()
  })

  it('probe unreachable → nothing changes; the attempt stands for the next try', async () => {
    const d = base({ probe: vi.fn(async () => ({ ok: false as const, error: 'offline' })) })
    expect(await runResolveFlow(d)).toBe('unreachable')
    expect(d.clear).not.toHaveBeenCalled()
    expect(d.commit).not.toHaveBeenCalled()
  })
})

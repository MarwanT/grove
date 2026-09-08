import { describe, it, expect } from 'vitest'
import { buildPayload, buildSendable, tabValidity, resolveClosedOutcome } from './tabSync'
import type { LocalTab } from './types'
import { TAB_QTY_MAX, TAB_PRICE_MAX, TAB_LABEL_MAX, TAB_ITEM_LABEL_MAX, TAB_NOTE_MAX } from '../tabs/schema'

const base: LocalTab = {
  id: 'tab-1', label: 'Table 4', status: 'open', note: null, saleId: null,
  openedAt: '2026-07-30T10:00:00.000Z', closedAt: null,
  items: [
    { id: 'it-1', productId: 'p-1', name: 'Olive', qty: 2, unitPrice: 9, deliveredQty: 2 },
    { id: 'it-2', productId: 'p-2', name: 'American Coffee', qty: 1, unitPrice: 4, deliveredQty: 0 },
  ],
  checkout: null, sync: 'dirty', attempts: 0, lastError: null, updatedAt: '2026-07-30T10:05:00.000Z',
}

describe('buildPayload', () => {
  it('mirrors an open tab as open with no checkout', () => {
    const p = buildPayload(base)
    expect(p.tab.status).toBe('open')
    expect(p.checkout).toBeNull()
    expect(p.tab.id).toBe('tab-1')
  })

  // delivered_qty MUST be in the payload: sync_tab replaces the whole item set, so a
  // field omitted here is wiped server-side on every sync.
  it('maps items to the server column shape (menu lines: label null)', () => {
    const p = buildPayload(base)
    expect(p.items).toEqual([
      { id: 'it-1', product_id: 'p-1', qty: 2, unit_price_usd: 9, label: null, delivered_qty: 2 },
      { id: 'it-2', product_id: 'p-2', qty: 1, unit_price_usd: 4, label: null, delivered_qty: 0 },
    ])
  })

  it('a custom line carries product_id null + its name as the label', () => {
    const p = buildPayload({
      ...base,
      items: [{ id: 'it-9', productId: null, name: 'Extra sauce', qty: 1, unitPrice: 3, deliveredQty: 0 }],
    })
    expect(p.items).toEqual([
      { id: 'it-9', product_id: null, qty: 1, unit_price_usd: 3, label: 'Extra sauce', delivered_qty: 0 },
    ])
  })

  it('value mapping survives poison: null price stays null, counts coerce, served clamps', () => {
    const p = buildPayload({
      ...base,
      items: [
        { id: 'v1', productId: 'p-9', name: 'Free', qty: 1, unitPrice: null, deliveredQty: 0 },
        { id: 'v2', productId: 'p-8', name: 'Odd', qty: NaN, unitPrice: 2, deliveredQty: NaN },
      ],
    })
    expect(p.items[0].unit_price_usd).toBeNull()   // a genuinely absent price is sent as null
    expect(p.items[1].qty).toBe(0)                 // num(), not raw — NaN cannot serialise
    expect(p.items[1].delivered_qty).toBe(0)       // servedOf(), same reason
  })

  it('a cancelled tab syncs as void, no checkout', () => {
    const p = buildPayload({ ...base, status: 'void', closedAt: '2026-07-30T10:06:00.000Z' })
    expect(p.tab.status).toBe('void')
    expect(p.checkout).toBeNull()
  })

  it('a closed tab mirrors state as OPEN and carries the checkout (with saleId)', () => {
    // the sale is posted by checkoutTab; sync_tab only upserts the open state (so the
    // tab exists before tabs.sale_id is set — no dangling FK).
    const closed: LocalTab = {
      ...base, status: 'closed', saleId: 'sale-9', closedAt: '2026-07-30T10:07:00.000Z',
      checkout: { currency: 'lbp', usdLbpRate: 90000, discountUsd: 1, tipUsd: 2 },
    }
    const p = buildPayload(closed)
    expect(p.tab.status).toBe('open')
    // occurredAt is the tap instant (closedAt): a checkout drained after midnight lands on
    // the business day it was rung on, not the day it happened to sync.
    expect(p.checkout).toEqual({ saleId: 'sale-9', currency: 'lbp', usdLbpRate: 90000, discountUsd: 1, tipUsd: 2, occurredAt: '2026-07-30T10:07:00.000Z' })
  })
})

describe('resolveClosedOutcome', () => {
  // The sync route calls the idempotent checkoutTab even when sync_tab reports the tab
  // closed, and returns the recorded saleId. If that saleId is the one THIS device minted
  // at checkoutLocal AND the tab hasn't been touched since that checkout (updatedAt ===
  // closedAt — checkoutLocal stamps both from one clock read), the "closed" tab is our
  // own committed checkout whose HTTP response was lost — a success, not a conflict.
  const closedTab: LocalTab = {
    ...base, status: 'closed', saleId: 'sale-mine',
    closedAt: '2026-07-30T10:07:00.000Z', updatedAt: '2026-07-30T10:07:00.000Z',
    checkout: { currency: 'usd' },
  }

  it('own committed checkout (server sale id matches, tab untouched since) → ok', () => {
    expect(resolveClosedOutcome(closedTab, 'sale-mine')).toEqual({ kind: 'ok', saleId: 'sale-mine' })
  })

  it('items were added AFTER the checkout (stale window) → close-conflict, not silent loss', () => {
    // e.g. another window moved items onto this already-checked-out tab: they were never
    // applied server-side, so marking clean would evaporate them unbilled. The conflict
    // notice ("re-ring items you added") is the correct outcome.
    const touched = { ...closedTab, updatedAt: '2026-07-30T10:09:00.000Z' }
    expect(resolveClosedOutcome(touched, 'sale-mine')).toEqual({ kind: 'closed' })
  })

  it('closed by another device (different sale id) → close-conflict', () => {
    expect(resolveClosedOutcome(closedTab, 'sale-theirs')).toEqual({ kind: 'closed' })
  })

  it('an open-tab edit hitting a closed server tab → close-conflict', () => {
    expect(resolveClosedOutcome(base, 'sale-any')).toEqual({ kind: 'closed' })
    expect(resolveClosedOutcome(base, null)).toEqual({ kind: 'closed' })
  })

  it('a local checkout with no server sale id → close-conflict (nothing to match)', () => {
    expect(resolveClosedOutcome(closedTab, null)).toEqual({ kind: 'closed' })
  })

  it('an OPEN tab our own payment emptied → ok, not "checked out on another device"', () => {
    // Round 14: dirty tab, split payment pays every line, app dies before the pay route's
    // tabClosed answer lands. The resend meets the server's 'closed'; the recorded sale id
    // plus the empty item list identify it as our own payment.
    const emptied = { ...base, items: [], saleId: 'sale-mine' }
    expect(resolveClosedOutcome(emptied, 'sale-mine')).toEqual({ kind: 'ok', saleId: 'sale-mine' })
    // Lines still on the tab were never applied server-side — the conflict notice stays.
    expect(resolveClosedOutcome({ ...base, saleId: 'sale-mine' }, 'sale-mine')).toEqual({ kind: 'closed' })
    // A different sale closed it → genuinely another device.
    expect(resolveClosedOutcome(emptied, 'sale-theirs')).toEqual({ kind: 'closed' })
  })
})



/**
 * Display strings REPAIR where money BLOCKS. A pasted 250-char item name or an over-long
 * legacy label used to pass the filter (it only screened numbers), 400 against the schema's
 * .max(), and wedge the tab exactly like a NaN qty — for a value that truncation fixes
 * losslessly enough. Entry caps stop new occurrences; this is the legacy-data guard.
 */
describe('buildPayload — string repair', () => {
  const tab = (over: Partial<LocalTab>): LocalTab => ({
    id: 't1', label: 'T1', status: 'open', note: null, saleId: null,
    openedAt: '2026-09-01T10:00:00.000Z', closedAt: null, items: [], checkout: null,
    sync: 'dirty', attempts: 0, lastError: null, updatedAt: '2026-09-01T10:00:00.000Z',
    ...over,
  })

  it('truncates an over-long tab label to the schema ceiling, trimmed', () => {
    const p = buildPayload(tab({ label: '  ' + 'x'.repeat(TAB_LABEL_MAX + 40) }))
    expect(p.tab.label).toBe('x'.repeat(TAB_LABEL_MAX))
  })

  it('an all-whitespace legacy label syncs as "Table" rather than 400ing on min(1)', () => {
    expect(buildPayload(tab({ label: '   ' })).tab.label).toBe('Table')
  })

  it('truncates an over-long custom-line name and blanks to a placeholder', () => {
    const items = [
      { id: 'a', productId: null, name: 'y'.repeat(TAB_ITEM_LABEL_MAX + 60), qty: 1, unitPrice: 2, deliveredQty: 0 },
      { id: 'b', productId: null, name: '  ', qty: 1, unitPrice: 2, deliveredQty: 0 },
    ]
    const p = buildPayload(tab({ items }))
    expect(p.items[0].label).toBe('y'.repeat(TAB_ITEM_LABEL_MAX))
    expect(p.items[1].label).toBe('—')
  })

  it('truncates an over-long note instead of wedging on it', () => {
    expect(buildPayload(tab({ note: 'n'.repeat(TAB_NOTE_MAX + 9) })).tab.note).toHaveLength(TAB_NOTE_MAX)
  })
})

/**
 * Validity has one source — syncTabSchema, parsed over the actual payload — and these tests
 * hold the TRANSLATION and the void-drop rule. The old payloadProblem re-implemented the
 * schema's bounds by hand, and six review rounds each found a field the copy missed; there
 * is deliberately no "whatever passes must parse" property test any more, because
 * tabValidity IS the parse — the property holds by construction.
 */
describe('tabValidity — schema-derived, cashier-translated', () => {
  const uid = () => crypto.randomUUID()
  const tab = (over: Partial<LocalTab>): LocalTab => ({
    id: uid(), label: 'T1', status: 'open', note: null, saleId: null,
    openedAt: '2026-09-01T10:00:00.000Z', closedAt: null, items: [], checkout: null,
    sync: 'dirty', attempts: 0, lastError: null, updatedAt: '2026-09-01T10:00:00.000Z',
    ...over,
  })
  const line = (over: Partial<LocalTab['items'][number]> = {}) => ({
    id: uid(), productId: uid(), name: 'Espresso', qty: 1, unitPrice: 2, deliveredQty: 0, ...over,
  })

  it.each([
    ['NaN', NaN], ['zero', 0], ['negative', -3], ['over the ceiling', TAB_QTY_MAX + 1],
  ])('refuses a %s qty, naming the line', (_l, qty) => {
    expect(tabValidity(tab({ items: [line({ qty })] }))).toMatch(/"Espresso".*quantity/)
  })

  it.each([
    ['NaN', NaN], ['negative', -2], ['over the ceiling', TAB_PRICE_MAX + 1],
  ])('refuses a %s price, naming the line', (_l, unitPrice) => {
    expect(tabValidity(tab({ items: [line({ unitPrice })] }))).toMatch(/"Espresso".*price/)
  })

  it('accepts the ceilings, a null price, and names the FIRST bad line of several', () => {
    expect(tabValidity(tab({ items: [
      line({ qty: TAB_QTY_MAX, unitPrice: TAB_PRICE_MAX }), line({ unitPrice: null }),
    ] }))).toBeNull()
    expect(tabValidity(tab({ items: [
      line({ name: 'Bad One', qty: NaN }), line({ name: 'Bad Two', unitPrice: -1 }),
    ] }))).toContain('Bad One')
  })

  it('translates the duplicate-product refinement into an action', () => {
    const productId = uid()
    const msg = tabValidity(tab({ items: [line({ productId }), line({ productId, name: 'Twin' })] }))
    expect(msg).toMatch(/share one product/)
  })

  it('a MISSING or zero rate reads as missing — never as "far too large"', () => {
    // Round 16 (below-cap, verified): the translator ignored issue.code, so .positive()'s
    // too_small rendered with the too_big sentence, and only the forbidden imperative
    // pre-check hid it. Both directions now have their own words, from the shared module.
    const closed = (checkout: LocalTab['checkout']) =>
      tab({ status: 'closed', items: [line()], checkout })
    expect(tabValidity(closed({ saleId: crypto.randomUUID(), currency: 'lbp', usdLbpRate: 0 }), 'entry'))
      .toBe('Enter the USD→LBP rate.')
    expect(tabValidity(closed({ saleId: crypto.randomUUID(), currency: 'lbp', usdLbpRate: NaN }), 'entry'))
      .toBe('Enter the USD→LBP rate.')
    expect(tabValidity(closed({ saleId: crypto.randomUUID(), currency: 'lbp', usdLbpRate: 2_000_000_000 }), 'entry'))
      .toMatch(/far too large/)
  })

  it('refuses checkout-block problems with the reopen phrasing at sync, the fix phrasing at entry', () => {
    const closed = (checkout: LocalTab['checkout']) =>
      tab({ status: 'closed', items: [line()], checkout })
    expect(tabValidity(closed({ saleId: uid(), currency: 'usd', tipUsd: TAB_PRICE_MAX + 1 })))
      .toMatch(/tip or discount.*reopen/)
    expect(tabValidity(closed({ saleId: uid(), currency: 'usd', tipUsd: TAB_PRICE_MAX + 1 }), 'entry'))
      .toMatch(/switch the currency toggle/)
    expect(tabValidity(closed({ saleId: uid(), currency: 'lbp', usdLbpRate: 2_000_000_000 })))
      .toMatch(/rate is out of range/)
    expect(tabValidity(closed({ saleId: uid(), currency: 'lbp' }))).toMatch(/no USD→LBP rate/)
    expect(tabValidity(closed({ saleId: uid(), currency: 'lbp', usdLbpRate: 90_000, tipUsd: TAB_PRICE_MAX })))
      .toBeNull()
  })

  it('a bound that exists ONLY in the schema is still enforced (no hand-copy to forget)', () => {
    // occurredAt's datetime() format was never in payloadProblem's copy — the class killer
    // in one assertion: anything the schema checks, tabValidity checks.
    expect(tabValidity(tab({ status: 'closed', items: [line()],
      checkout: { saleId: uid(), currency: 'usd', occurredAt: 'yesterday-ish' } })))
      .not.toBeNull()
  })

  it('buildPayload never filters an open or closed tab — even a line the old filter dropped', () => {
    const t = tab({ items: [line({ unitPrice: NaN }), line()] })
    expect(buildPayload(t).items).toHaveLength(2)
  })
})

/**
 * The one exception to block-don't-drop: a VOID tab records no sale, so its lines carry no
 * money meaning — and a poisoned line must not wedge a cancellation forever (failed-void
 * had no exit at all). The dropped indices come from the schema's own issues.
 */
describe('buildSendable — void tabs shed unsendable lines', () => {
  const uid = () => crypto.randomUUID()
  const base = (status: LocalTab['status'], items: LocalTab['items']): LocalTab => ({
    id: uid(), label: 'T1', status, note: null, saleId: null,
    openedAt: '2026-09-01T10:00:00.000Z', closedAt: null, items, checkout: null,
    sync: 'dirty', attempts: 0, lastError: null, updatedAt: '2026-09-01T10:00:00.000Z',
  })
  const line = (over: object = {}) => ({
    id: uid(), productId: uid(), name: 'Espresso', qty: 1, unitPrice: 2, deliveredQty: 0, ...over,
  })

  it('a void tab with a poisoned line syncs without it', () => {
    const good = line()
    const { payload, problem } = buildSendable(base('void', [line({ qty: NaN }) as never, good]))
    expect(problem).toBeNull()
    expect(payload.items.map(i => i.id)).toEqual([good.id])
    expect(payload.tab.status).toBe('void')
  })

  it('an OPEN tab with the same line is refused, never trimmed', () => {
    const { payload, problem } = buildSendable(base('open', [line({ qty: NaN }) as never, line()]))
    expect(problem).toMatch(/quantity/)
    expect(payload.items).toHaveLength(2)
  })

  it('a void tab over the line cap is truncated, not wedged', () => {
    // The cap's issue has no per-item index, so the index-based shed alone could not fix it
    // and a >cap cancellation parked at `failed` forever — on a tab that records no sale.
    const many = Array.from({ length: 501 }, () => line())
    const { payload, problem } = buildSendable(base('void', many))
    expect(problem).toBeNull()
    expect(payload.items).toHaveLength(500)
  })

  it('a healthy tab passes straight through', () => {
    const { payload, problem } = buildSendable(base('open', [line()]))
    expect(problem).toBeNull()
    expect(payload.items).toHaveLength(1)
  })
})


describe('buildPayload: the checkout carries its tap instant', () => {
  const closed = {
    ...base, status: 'closed' as const, closedAt: '2026-09-09T22:07:00.000Z',
    checkout: { currency: 'usd' as const, saleId: 'sale-1' },
  }
  it('falls back to closedAt when the checkout did not pick a date', () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect((buildPayload(closed as any).checkout as any).occurredAt).toBe('2026-09-09T22:07:00.000Z')
  })
  it('keeps an explicitly picked date', () => {
    const picked = { ...closed, checkout: { ...closed.checkout, occurredAt: '2026-09-08T12:00:00.000Z' } }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect((buildPayload(picked as any).checkout as any).occurredAt).toBe('2026-09-08T12:00:00.000Z')
  })
})

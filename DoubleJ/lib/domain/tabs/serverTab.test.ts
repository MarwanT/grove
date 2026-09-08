import { describe, it, expect } from 'vitest'
import { serverTabsSchema } from './serverTab'

/**
 * The reconcile's payload is validated, not cast: hydrateTabs coerces with Number(), so a
 * row missing qty would write Number(undefined) = NaN straight into IndexedDB — the exact
 * poison the num()/payloadProblem apparatus exists to keep out, planted by the one entry
 * point for unvalidated network data.
 */
describe('serverTabsSchema', () => {
  const id = () => crypto.randomUUID()
  const tab = (over: object = {}, item: object | null = {}) => ({
    id: id(), label: 'Table 4', status: 'open', note: null, sale_id: null,
    opened_at: '2026-09-01T10:00:00+00:00', closed_at: null,
    tab_items: item === null ? [] : [{
      id: id(), product_id: id(), label: null, qty: 2, unit_price_usd: 3.5,
      delivered_qty: 1, product: { name: 'Espresso', cost_class: 'produced' }, ...item,
    }],
    ...over,
  })

  it('accepts the real listOpenTabs shape, extra embed columns included', () => {
    const r = serverTabsSchema.safeParse([tab()])
    expect(r.error?.issues ?? []).toEqual([])
    expect(r.success).toBe(true)
  })

  it('defaults a missing tab_items to an empty array, as hydrateTabs assumes', () => {
    const bare: Record<string, unknown> = { ...tab() }
    delete bare.tab_items
    const r = serverTabsSchema.safeParse([bare])
    expect(r.success).toBe(true)
    if (r.success) expect(r.data[0].tab_items).toEqual([])
  })

  it('rejects a row with qty missing — the NaN-into-the-store case', () => {
    expect(serverTabsSchema.safeParse([tab({}, { qty: undefined })]).success).toBe(false)
  })

  it('rejects a qty that arrives as null (JSON has no NaN; null is its spelling)', () => {
    expect(serverTabsSchema.safeParse([tab({}, { qty: null })]).success).toBe(false)
  })

  it('rejects an unknown status rather than guessing what it means', () => {
    expect(serverTabsSchema.safeParse([tab({ status: 'archived' })]).success).toBe(false)
  })
})

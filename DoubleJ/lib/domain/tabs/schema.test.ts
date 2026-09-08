import { describe, it, expect } from 'vitest'
import { syncTabSchema, payTabItemsSchema } from './schema'

const U = {
  tab:   '10000000-0000-4000-8000-000000000001',
  item1: '20000000-0000-4000-8000-000000000001',
  item2: '20000000-0000-4000-8000-000000000002',
  prod1: '30000000-0000-4000-8000-000000000001',
  sale:  '40000000-0000-4000-8000-000000000001',
}
const tab = { id: U.tab, label: 'Table 1', status: 'open' as const, note: null, opened_at: '2026-07-31T10:00:00.000Z' }
const menuItem = { id: U.item1, product_id: U.prod1, qty: 1, unit_price_usd: 5 }
const customItem = (id: string) => ({ id, product_id: null, label: 'Extra sauce', qty: 1, unit_price_usd: 3 })

describe('syncTabSchema', () => {
  it('accepts a valid open tab (one menu line, no checkout)', () => {
    expect(syncTabSchema.safeParse({ tab, items: [menuItem], checkout: null }).success).toBe(true)
  })

  it('rejects two lines with the same product_id (would violate the partial-unique index)', () => {
    const dup = { tab, items: [menuItem, { ...menuItem, id: U.item2 }], checkout: null }
    expect(syncTabSchema.safeParse(dup).success).toBe(false)
  })

  it('rejects two lines with the same item id (PK collision)', () => {
    const dup = { tab, items: [menuItem, { ...menuItem, product_id: '30000000-0000-4000-8000-000000000002' }], checkout: null }
    expect(syncTabSchema.safeParse(dup).success).toBe(false)
  })

  it('allows multiple custom lines (null product_id is not deduped)', () => {
    const ok = { tab, items: [customItem(U.item1), customItem(U.item2)], checkout: null }
    expect(syncTabSchema.safeParse(ok).success).toBe(true)
  })

  it('rejects a line with neither a product nor a label', () => {
    const bad = { tab, items: [{ id: U.item1, product_id: null, qty: 1, unit_price_usd: 3 }], checkout: null }
    expect(syncTabSchema.safeParse(bad).success).toBe(false)
  })

  it('rejects a checkout with no items (would 409 and drop the sale)', () => {
    const bad = { tab, items: [], checkout: { saleId: U.sale, currency: 'usd' as const } }
    expect(syncTabSchema.safeParse(bad).success).toBe(false)
  })
})

describe('payTabItemsSchema', () => {
  it('accepts distinct tab-item lines', () => {
    const ok = { lines: [{ tabItemId: U.item1, qty: 1 }, { tabItemId: U.item2, qty: 2 }], currency: 'usd' as const }
    expect(payTabItemsSchema.safeParse(ok).success).toBe(true)
  })

  it('rejects a duplicate tabItemId (per-line qty check does not sum → would over-pay)', () => {
    const dup = { lines: [{ tabItemId: U.item1, qty: 3 }, { tabItemId: U.item1, qty: 3 }], currency: 'usd' as const }
    expect(payTabItemsSchema.safeParse(dup).success).toBe(false)
  })

  it('requires the day rate for an LBP payment', () => {
    const noRate = { lines: [{ tabItemId: U.item1, qty: 1 }], currency: 'lbp' as const }
    expect(payTabItemsSchema.safeParse(noRate).success).toBe(false)
  })

  it('carries an optional client-minted saleId for idempotent retries', () => {
    const ok = { lines: [{ tabItemId: U.item1, qty: 1 }], currency: 'usd' as const, saleId: U.sale }
    expect(payTabItemsSchema.safeParse(ok).success).toBe(true)
  })
})

describe('syncTabSchema.checkout', () => {
  const tab = { id: crypto.randomUUID(), label: 'T', status: 'open' as const, opened_at: '2026-09-01T10:00:00Z' }
  const item = { id: crypto.randomUUID(), product_id: crypto.randomUUID(), qty: 1, unit_price_usd: 3 }
  const checkout = (over: object) => syncTabSchema.safeParse({
    tab, items: [item],
    checkout: { saleId: crypto.randomUUID(), currency: 'usd', ...over },
  })

  it('rejects an LBP checkout with no rate — the rule its sibling schemas already carry', () => {
    expect(checkout({ currency: 'lbp' }).success).toBe(false)
    expect(checkout({ currency: 'lbp', usdLbpRate: 90_000 }).success).toBe(true)
  })

  it('caps tip and discount at the shared money ceiling', () => {
    expect(checkout({ tipUsd: 1_000_001 }).success).toBe(false)
    expect(checkout({ discountUsd: 1_000_001 }).success).toBe(false)
    expect(checkout({ tipUsd: 1_000_000, discountUsd: 1_000_000 }).success).toBe(true)
  })
})


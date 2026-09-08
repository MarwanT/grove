/**
 * translateDemandIssue against REAL zod issues — the schema is parsed, never
 * hand-built issue objects, so a zod upgrade that changes issue codes turns these red
 * instead of silently routing every refusal to the generic sentence.
 */
import { describe, it, expect } from 'vitest'
import { createDemandOrderSchema } from './schema'
import { translateDemandIssue } from './translateDemandIssue'

const CUST = '11111111-2222-4000-8000-000000000001'
const P1 = '11111111-2222-4000-8000-000000000002'

const firstIssue = (body: object) => {
  const r = createDemandOrderSchema.safeParse(body)
  if (r.success) throw new Error('expected a refusal')
  return r.error.issues[0]
}

const base = (line: object) => ({ customerId: CUST, items: [{ productId: P1, qty: 1, ...line }] })

describe('translateDemandIssue — named sentences from real schema refusals', () => {
  it('a fractional qty names the line and says whole numbers', () => {
    const msg = translateDemandIssue(firstIssue(base({ qty: 2.5 })), ['Sourdough'])
    expect(msg).toContain('Sourdough')
    expect(msg).toContain('whole numbers')
    expect(msg).not.toContain('expected int')   // the raw zod text this replaces
  })
  it('a negative price names the line', () => {
    const msg = translateDemandIssue(firstIssue(base({ unitPrice: -3 })), ['Sourdough'])
    expect(msg).toContain('Sourdough')
    expect(msg).toContain('negative price')
  })
  it('an over-cap price and note get named sentences', () => {
    expect(translateDemandIssue(firstIssue(base({ unitPrice: 2_000_000 })), ['Bread'])).toContain('priced over')
    expect(translateDemandIssue(firstIssue({ customerId: CUST, note: 'x'.repeat(501), items: [{ productId: P1, qty: 1 }] }), []))
      .toContain('note is too long')
  })
  it('an empty items array asks for a product', () => {
    expect(translateDemandIssue(firstIssue({ customerId: CUST, items: [] }), [])).toContain('at least one product')
  })
})

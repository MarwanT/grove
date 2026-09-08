import { z } from 'zod'

const uuid    = z.string().uuid()
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD')

/**
 * A receipt line is one of two kinds:
 *   - ingredient: feeds stock + $/g cost. Needs ingredient_id + weight (g).
 *   - supply:     a pure expense (utensils, tools, packaging). Just a
 *                 description + quantity + price; no grams, no stock.
 * `linePrice` is the total paid for the line in the receipt's currency (USD,
 * or LBP in LBP mode — the service converts it).
 *
 * Discriminated union members must be plain objects (no `.refine`), so the
 * ingredient-only rule `remaining ≤ quantity` is enforced by a superRefine on
 * the whole receipt below.
 */
const ingredientLineSchema = z.object({
  kind:         z.literal('ingredient'),
  ingredientId: uuid,
  brand:        z.string().trim().max(80).optional(),
  weightG:      z.number().positive(),
  quantity:     z.number().int().min(1),
  remaining:    z.number().int().min(0),
  linePrice:    z.number().positive(),
})

const supplyLineSchema = z.object({
  kind:        z.literal('supply'),
  description: z.string().trim().min(1, 'Description is required').max(120),
  quantity:    z.number().int().min(1),
  linePrice:   z.number().positive(),
})

const receiptItemSchema = z.discriminatedUnion('kind', [ingredientLineSchema, supplyLineSchema])
export type ReceiptItemInput = z.infer<typeof receiptItemSchema>

/**
 * A whole receipt = one store visit. Currency + rate live on the header (one
 * trip is paid in one currency at one rate). In LBP mode the rate is required
 * and the service converts each line to USD (linePrice / rate).
 */
const headerFields = {
  storeId:     uuid,
  purchasedAt: isoDate,
  note:        z.string().trim().max(500).optional(),
  items:       z.array(receiptItemSchema).min(1, 'Add at least one item'),
}

export const createReceiptSchema = z.discriminatedUnion('currency', [
  z.object({ currency: z.literal('usd'), ...headerFields }),
  z.object({ currency: z.literal('lbp'), rate: z.number().positive(), ...headerFields }),
]).superRefine((val, ctx) => {
  val.items.forEach((it, i) => {
    if (it.kind === 'ingredient' && it.remaining > it.quantity) {
      ctx.addIssue({
        code:    z.ZodIssueCode.custom,
        message: 'remaining must be ≤ quantity',
        path:    ['items', i, 'remaining'],
      })
    }
  })
})
export type CreateReceiptInput = z.infer<typeof createReceiptSchema>

/**
 * Body for PATCH /api/receipts/[id]/items/[itemId] — only `remaining` is
 * mutable, and only meaningful for ingredient lines. Everything else is
 * immutable (correction = delete the receipt and re-enter it).
 */
export const updateReceiptItemRemainingSchema = z.object({
  remaining: z.number().int().min(0),
})
export type UpdateReceiptItemRemainingInput = z.infer<typeof updateReceiptItemRemainingSchema>

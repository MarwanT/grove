import { z } from 'zod'
// The ONE money ceiling — a literal here was the drift class the ledger schema closed
// in round 21: if PRICE_MAX ever moves, orders priced in the gap must fail HERE, not
// become permanently un-handoverable against a stricter sale schema.
import { PRICE_MAX } from '@/lib/domain/money'

const uuid = z.string().uuid()
// Dates arrive as 'YYYY-MM-DD' strings; the DB casts them to `date`.
const dateStr = z.string().min(1)

const demandLine = z.object({
  productId: uuid,
  qty:       z.number().int().positive().max(100_000),
  unitPrice: z.number().nonnegative().max(PRICE_MAX).nullable().optional(),
})

/**
 * Register a demand order: a customer wants these products by an optional date.
 * Prices snapshot `products.retail_price` at add time (editable). Any cost_class
 * is sellable as demand.
 */
export const createDemandOrderSchema = z.object({
  customerId:      uuid,
  // `taken_by` is NOT accepted from the client — attribution is the authenticated
  // user, set server-side in the route. Keeping it out of the schema prevents spoofing.
  neededBy:        dateStr.nullable().optional(),
  deliveryAddress: z.string().trim().max(500).nullable().optional(),
  note:            z.string().trim().max(500).nullable().optional(),
  items:           z.array(demandLine).min(1, 'Add at least one product'),
})
export type CreateDemandOrderInput = z.infer<typeof createDemandOrderSchema>

/**
 * Edit a demand order: replace its lines and/or toggle delivered / cancelled.
 * `items` replaces the whole line set (rejected 409 by the RPC if any line is
 * already fulfilled — forward-safety for Slice 4). delivered/cancelled are
 * order-level and write NO product_movements (planning-only in Slice 3).
 */
export const updateDemandOrderSchema = z.object({
  items:     z.array(demandLine).min(1).optional(),
  delivered: z.boolean().optional(),
  cancelled: z.boolean().optional(),
}).refine(o => Object.keys(o).length > 0, { message: 'No fields to update' })
  // One lifecycle flag per call: delivered+cancelled together has no meaning (which
  // wins?) and no caller sends it — the server RPC enforces the exclusion per-state,
  // this refine just refuses the ambiguous request shape outright.
  .refine(o => !(o.delivered !== undefined && o.cancelled !== undefined),
    { message: 'Set delivered or cancelled, not both at once' })
export type UpdateDemandOrderInput = z.infer<typeof updateDemandOrderSchema>

/**
 * Pull reviewed subscription cards into demand: one demand order per customer
 * group. The client resolves each active subscription's `default_product_id` +
 * quantity into lines before sending.
 */
export const pullSubscriptionsSchema = z.object({
  orders: z.array(z.object({
    customerId: uuid,
    neededBy:   dateStr.nullable().optional(),
    items:      z.array(demandLine).min(1),
  })).min(1, 'Nothing to pull'),
})
export type PullSubscriptionsInput = z.infer<typeof pullSubscriptionsSchema>

/**
 * Mark some of an order's lines "missing" (unfulfilled) — the customer no-showed or
 * a reserved loaf was sold to a walk-in. The RPC caps each line so
 * fulfilled_qty + missing_qty never exceeds qty. Writes no stock movement.
 */
export const markMissingSchema = z.object({
  lines: z.array(z.object({
    orderItemId: uuid,
    qty:         z.number().int().positive().max(100_000),
  })).min(1, 'Nothing to mark missing'),
})
export type MarkMissingInput = z.infer<typeof markMissingSchema>

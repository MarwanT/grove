import { z } from 'zod'

/** A manual stock correction: a signed, non-zero whole quantity for one product. */
export const stockAdjustmentSchema = z.object({
  productId: z.string().uuid(),
  qty:       z.number().int().min(-1_000_000).max(1_000_000)
                .refine(n => n !== 0, { message: 'Quantity cannot be zero' }),
  note:      z.string().trim().max(200).optional(),
})
export type StockAdjustmentInput = z.infer<typeof stockAdjustmentSchema>

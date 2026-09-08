import { z } from 'zod'

const uuidOrNull = z.string().uuid().nullable()

export const createSubscriptionSchema = z.object({
  customerId:      z.string().uuid(),
  defaultQuantity: z.number().int().positive().max(10_000).default(1),
  active:          z.boolean().default(true),
})
export type CreateSubscriptionInput = z.infer<typeof createSubscriptionSchema>

/**
 * Every field optional — the editor saves one control at a time. `null` is meaningful
 * (clearing a default), so the route tests for `undefined` rather than falsiness.
 */
export const updateSubscriptionSchema = z.object({
  defaultType:               z.string().trim().min(1).max(60).optional(),
  defaultFlourCompositionId: uuidOrNull.optional(),
  defaultRecipeId:           uuidOrNull.optional(),
  defaultProductId:          uuidOrNull.optional(),
  defaultQuantity:           z.number().int().positive().max(10_000).optional(),
  active:                    z.boolean().optional(),
  note:                      z.string().trim().max(500).nullable().optional(),
}).refine(b => Object.keys(b).length > 0, { message: 'Nothing to update' })
export type UpdateSubscriptionInput = z.infer<typeof updateSubscriptionSchema>

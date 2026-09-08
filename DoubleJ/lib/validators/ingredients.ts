import { z } from 'zod'

export const createIngredientSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(80),
})
export type CreateIngredientInput = z.infer<typeof createIngredientSchema>

/**
 * Either field may be sent; at least one must be present. `null` for the
 * threshold clears the alert; omitting the field leaves it unchanged.
 */
export const updateIngredientSchema = z.object({
  name:                  z.string().trim().min(1).max(80).optional(),
  low_stock_threshold_g: z.number().min(0).nullable().optional(),
}).refine(v => v.name !== undefined || v.low_stock_threshold_g !== undefined, {
  message: 'Provide a name or a threshold to update.',
})
export type UpdateIngredientInput = z.infer<typeof updateIngredientSchema>

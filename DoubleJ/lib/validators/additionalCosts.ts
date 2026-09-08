import { z } from 'zod'

export const OVERHEAD_ROLES = ['overhead', 'kneader', 'baker', 'order_taker'] as const

export const createAdditionalCostSchema = z.object({
  label:         z.string().trim().min(1).max(120).default('New cost'),
  amountPerLoaf: z.number().nonnegative().max(1_000_000).default(0),
  displayed:     z.boolean().default(true),
  role:          z.enum(OVERHEAD_ROLES).default('overhead'),
})
export type CreateAdditionalCostInput = z.infer<typeof createAdditionalCostSchema>

export const updateAdditionalCostSchema = z.object({
  label:         z.string().trim().min(1).max(120).optional(),
  amountPerLoaf: z.number().nonnegative().max(1_000_000).optional(),
  displayed:     z.boolean().optional(),
  role:          z.enum(OVERHEAD_ROLES).optional(),
}).refine(b => Object.keys(b).length > 0, { message: 'Nothing to update' })
export type UpdateAdditionalCostInput = z.infer<typeof updateAdditionalCostSchema>

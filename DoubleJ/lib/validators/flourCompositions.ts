import { z } from 'zod'

const uuid  = z.string().uuid()
const grams = z.number().nonnegative()
const name  = z.string().trim().min(1, 'Name is required').max(120)

const partSchema = z.object({
  ingredient_id: uuid,
  grams:         grams,
})

export const createFlourCompositionSchema = z.object({
  name:  name,
  parts: z.array(partSchema).default([]),
})
export type CreateFlourCompositionInput = z.infer<typeof createFlourCompositionSchema>

export const updateFlourCompositionSchema = z.object({
  name:        name.optional(),
  archived_at: z.string().datetime({ offset: true }).nullable().optional(),
  parts:       z.array(partSchema).optional(),
}).refine(
  data => Object.keys(data).length > 0,
  { message: 'At least one field must be provided' },
)
export type UpdateFlourCompositionInput = z.infer<typeof updateFlourCompositionSchema>

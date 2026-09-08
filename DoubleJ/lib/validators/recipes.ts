import { z } from 'zod'

const uuid  = z.string().uuid()
const grams = z.number().nonnegative()
const name  = z.string().trim().min(1, 'Name is required').max(120)
const price = z.number().nonnegative()

// One ingredient row inside a recipe's parts list. Sent in full whenever
// the parts editor saves — the server replaces all parts in one atomic
// statement (see replace_recipe_parts), so partial diffs are unnecessary.
const partSchema = z.object({
  ingredient_id: uuid,
  grams:         grams,
})

export const createRecipeSchema = z.object({
  name:            name,
  default_price:   price.nullish(),
  wholesale_price: price.nullish(),
  parts:           z.array(partSchema).default([]),
})
export type CreateRecipeInput = z.infer<typeof createRecipeSchema>

// Partial update. When `parts` is present the server delegates to the
// RPC so the in-use check + delete-then-insert is atomic and locked
// recipes can't have their parts changed.
export const updateRecipeSchema = z.object({
  name:            name.optional(),
  default_price:   price.nullable().optional(),
  wholesale_price: price.nullable().optional(),
  archived_at:     z.string().datetime({ offset: true }).nullable().optional(),
  parts:           z.array(partSchema).optional(),
}).refine(
  data => Object.keys(data).length > 0,
  { message: 'At least one field must be provided' },
)
export type UpdateRecipeInput = z.infer<typeof updateRecipeSchema>

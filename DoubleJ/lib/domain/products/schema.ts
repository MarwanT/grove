import { z } from 'zod'
import { PRICE_MAX } from '@/lib/domain/money'

const uuid = z.string().uuid()

/**
 * A menu product as the POS knows it: a name, a menu section, a retail price, whether it
 * shows on the POS, and an optional flat unit cost (the module's default cost port reads
 * it). A host with a richer cost model extends the table and keeps its own write path.
 */
export const createProductSchema = z.object({
  name:        z.string().trim().min(1, 'Name is required').max(120),
  sectionId:   uuid.optional(),          // POS menu section
  menuVisible: z.boolean().optional(),   // default true; false = hidden from the POS
  retailPrice: z.number().nonnegative().max(PRICE_MAX).optional(),
  unitCostUsd: z.number().nonnegative().max(PRICE_MAX).optional(),
})
export type CreateProductInput = z.infer<typeof createProductSchema>

/** Partial update. Nullable fields can be cleared. */
export const updateProductSchema = z.object({
  name:        z.string().trim().min(1).max(120).optional(),
  sectionId:   uuid.nullable().optional(),
  menuVisible: z.boolean().optional(),
  // Capped like a tab line's unit price, because it IS one: addOrIncrement copies this
  // value onto every tab the product is added to, and an over-ceiling price there blocks
  // the whole tab's sync with a remedy ("void it and re-add it") that re-adds the same
  // value. The bound belongs where the number enters the catalog.
  retailPrice: z.number().nonnegative().max(PRICE_MAX).nullable().optional(),
  unitCostUsd: z.number().nonnegative().max(PRICE_MAX).nullable().optional(),
  archived_at: z.string().nullable().optional(),
}).refine(obj => Object.keys(obj).length > 0, { message: 'No fields to update' })
export type UpdateProductInput = z.infer<typeof updateProductSchema>

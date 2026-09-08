import { z } from 'zod'
import { PRICE_MAX } from '@/lib/domain/money'

const uuid = z.string().uuid()

/**
 * A bill-of-materials line for an assembled product. A component is either an
 * ingredient (grams × $/g) or another product (quantity × that product's unit
 * cost). Discriminated on `kind`; the service maps it to the `component_kind`
 * DB column.
 */
const bomIngredientLine = z.object({
  kind:         z.literal('ingredient'),
  ingredientId: uuid,
  grams:        z.number().positive(),
})
const bomProductLine = z.object({
  kind:               z.literal('product'),
  componentProductId: uuid,
  quantity:           z.number().positive(),
})
const bomLineSchema = z.discriminatedUnion('kind', [bomIngredientLine, bomProductLine])
export type BomLineInput = z.infer<typeof bomLineSchema>

// Shared header fields across all three cost classes.
const baseFields = {
  name:        z.string().trim().min(1, 'Name is required').max(120),
  sectionId:   uuid.optional(),          // POS menu section
  menuVisible: z.boolean().optional(),   // default true; false = building block
  retailPrice: z.number().nonnegative().max(PRICE_MAX).optional(),
}

/**
 * Create a product. Discriminated on `cost_class` so each class only accepts the
 * fields that make sense for it (the DB `products_class_shape` check mirrors this):
 *   produced  — recipe + default flour composition (cost from the recipe pipeline)
 *   assembled — a bill-of-materials (ingredients and/or sub-products)
 *   resale    — a buy price (buy → sell margin)
 */
export const createProductSchema = z.discriminatedUnion('cost_class', [
  z.object({
    cost_class:         z.literal('produced'),
    ...baseFields,
    recipeId:           uuid.optional(),
    flourCompositionId: uuid.optional(),
    laborCostUsd:       z.number().nonnegative().optional(),
  }),
  z.object({
    cost_class:   z.literal('assembled'),
    ...baseFields,
    laborCostUsd: z.number().nonnegative().optional(),
    bom:          z.array(bomLineSchema).default([]),
  }),
  z.object({
    cost_class:  z.literal('resale'),
    ...baseFields,
    buyPriceUsd: z.number().nonnegative().optional(),
  }),
])
export type CreateProductInput = z.infer<typeof createProductSchema>

/**
 * Partial update. `cost_class` is immutable (changing a product's class would
 * invalidate its cost basis + the shape check). Nullable fields can be cleared.
 * `bom` replaces the whole BOM (assembled only, in practice).
 */
export const updateProductSchema = z.object({
  name:               z.string().trim().min(1).max(120).optional(),
  sectionId:          uuid.nullable().optional(),
  menuVisible:        z.boolean().optional(),
  // Capped like a tab line's unit price, because it IS one: addOrIncrement copies this
  // value onto every tab the product is added to, and an over-ceiling price there blocks
  // the whole tab's sync with a remedy ("void it and re-add it") that re-adds the same
  // value. The bound belongs where the number enters the catalog.
  retailPrice:        z.number().nonnegative().max(PRICE_MAX).nullable().optional(),
  recipeId:           uuid.nullable().optional(),
  flourCompositionId: uuid.nullable().optional(),
  buyPriceUsd:        z.number().nonnegative().nullable().optional(),
  laborCostUsd:       z.number().nonnegative().optional(),
  archived_at:        z.string().nullable().optional(),
  bom:                z.array(bomLineSchema).optional(),
}).refine(obj => Object.keys(obj).length > 0, { message: 'No fields to update' })
export type UpdateProductInput = z.infer<typeof updateProductSchema>

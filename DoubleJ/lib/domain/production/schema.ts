import { z } from 'zod'

const uuid = z.string().uuid()
// Dates arrive as 'YYYY-MM-DD' strings; the DB casts them to `date`.
const dateStr = z.string().min(1)

const planLine = z.object({
  productId:  uuid,
  // Loaves are discrete; a plan line is a whole number ≥ 1.
  plannedQty: z.number().int().positive().max(100_000),
})

/**
 * Plan a bake: a required bake date (+ optional prep/knead/delivery), a note, and
 * the product-based plan lines (what you intend to bake). Produced products only —
 * the service enforces `cost_class='produced'`.
 */
export const planBakeSchema = z.object({
  bakeAt:     dateStr,
  prepAt:     z.string().optional(),
  kneadAt:    z.string().optional(),
  deliveryAt: z.string().optional(),
  note:       z.string().trim().max(500).optional(),
  items:      z.array(planLine).min(1, 'Add at least one product to bake'),
})
export type PlanBakeInput = z.infer<typeof planBakeSchema>

/**
 * Edit a bake plan pre-production. Dates/note apply unconditionally; `items`
 * replaces the whole plan (rejected 409 by the RPC if any line is already
 * produced). `cost_class` immutability etc. is enforced product-side.
 */
export const updateBakePlanSchema = z.object({
  bakeAt:     dateStr.optional(),
  prepAt:     z.string().nullable().optional(),
  kneadAt:    z.string().nullable().optional(),
  deliveryAt: z.string().nullable().optional(),
  note:       z.string().trim().max(500).nullable().optional(),
  items:      z.array(planLine).optional(),
}).refine(o => Object.keys(o).length > 0, { message: 'No fields to update' })
export type UpdateBakePlanInput = z.infer<typeof updateBakePlanSchema>

/**
 * Record production against a bake. Each entry is the amount produced NOW (a
 * whole delta ≥ 1); the pool + snapshot accumulate. `runId` is a client-generated
 * idempotency key — a retry with the same id is a no-op (record_bake_production's
 * production_runs guard), so a double-tap can't double-stock. Costs are computed
 * server-side, never trusted from the client.
 */
export const recordProductionSchema = z.object({
  runId: uuid,
  items: z.array(z.object({
    bakeItemId:  uuid,
    producedQty: z.number().int().positive().max(100_000),
  })).min(1, 'Nothing to record'),
})
export type RecordProductionInput = z.infer<typeof recordProductionSchema>

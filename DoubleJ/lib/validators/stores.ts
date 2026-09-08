import { z } from 'zod'

export const createStoreSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(80),
})
export type CreateStoreInput = z.infer<typeof createStoreSchema>

/**
 * Either field may be sent; at least one must be present. `archived_at` set to
 * an ISO string archives (hides from pickers); `null` un-archives.
 */
export const updateStoreSchema = z.object({
  name:        z.string().trim().min(1).max(80).optional(),
  archived_at: z.string().datetime({ offset: true }).nullable().optional(),
}).refine(v => v.name !== undefined || v.archived_at !== undefined, {
  message: 'Provide a name or archived_at to update.',
})
export type UpdateStoreInput = z.infer<typeof updateStoreSchema>

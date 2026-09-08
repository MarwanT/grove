import { z } from 'zod'

export const createMenuSectionSchema = z.object({
  name:       z.string().trim().min(1, 'Name is required').max(80),
  sort_order: z.number().int().optional(),
})
export type CreateMenuSectionInput = z.infer<typeof createMenuSectionSchema>

/**
 * Any field may be sent; at least one must be present. `sort_order` sets the POS
 * display order; `archived_at` set to an ISO string archives (hides from pickers),
 * `null` un-archives.
 */
export const updateMenuSectionSchema = z.object({
  name:        z.string().trim().min(1).max(80).optional(),
  sort_order:  z.number().int().optional(),
  archived_at: z.string().datetime({ offset: true }).nullable().optional(),
}).refine(v => v.name !== undefined || v.sort_order !== undefined || v.archived_at !== undefined, {
  message: 'Provide a name, sort_order, or archived_at to update.',
})
export type UpdateMenuSectionInput = z.infer<typeof updateMenuSectionSchema>

import { z } from 'zod'

const kindSchema = z.enum(['individual', 'internal', 'wholesale', 'staff'])

// Single source of truth for the customer name / phone / email / address /
// notes / kind shape. Used by POST /api/customers (create) and
// PATCH /api/customers/[id] (update). Empty strings are normalized to
// null at the validator boundary so we don't store "" for optional fields.
const nameSchema    = z.string().trim().min(1, 'Name is required').max(120)
const phoneSchema   = z.string().trim().max(40).nullable()
const notesSchema   = z.string().trim().max(2000).nullable()
const addressSchema = z.string().trim().max(500).nullable()
const emailSchema   = z.preprocess(
  v => (typeof v === 'string' && v.trim() === '' ? null : v),
  z.string().trim().email('Invalid email').nullable(),
)

export const createCustomerSchema = z.object({
  name:    nameSchema,
  phone:   phoneSchema.optional(),
  email:   emailSchema.optional(),
  address: addressSchema.optional(),
  notes:   notesSchema.optional(),
  kind:    kindSchema.optional(),
})
export type CreateCustomerInput = z.infer<typeof createCustomerSchema>

// Field-level merge: source's row is archived; target receives the
// `fields` overwrites, the source's orders + subscriptions, and a
// pointer back from source.merged_into. See the merge_customers RPC.
const uuid = z.string().uuid()
export const mergeCustomersSchema = z.object({
  targetId: uuid,
  fields:   z.object({
    name:    nameSchema.optional(),
    phone:   phoneSchema.optional(),
    notes:   notesSchema.optional(),
    kind:    kindSchema.optional(),
    email:   emailSchema.optional(),
    address: addressSchema.optional(),
  }).default({}),
})
export type MergeCustomersInput = z.infer<typeof mergeCustomersSchema>

export const updateCustomerSchema = z.object({
  name:        nameSchema.optional(),
  phone:       phoneSchema.optional(),
  email:       emailSchema.optional(),
  address:     addressSchema.optional(),
  notes:       notesSchema.optional(),
  kind:        kindSchema.optional(),
  archived_at: z.string().datetime({ offset: true }).nullable().optional(),
}).refine(
  data => Object.keys(data).length > 0,
  { message: 'At least one field must be provided' },
)
export type UpdateCustomerInput = z.infer<typeof updateCustomerSchema>

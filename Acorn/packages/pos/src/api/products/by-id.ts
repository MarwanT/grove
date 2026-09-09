import { NextResponse } from 'next/server'
import { authedRoute } from '../../server'
import { updateProductSchema } from '../../core/products'
import { updateProduct, deleteProduct } from '../../core/products'

/** PATCH /api/products/[id] — partial update of the core fields (name, section, price,
 *  visibility, unit cost, archived_at). Cost is snapshotted onto each sale line at sale
 *  time, so a price or cost edit only affects the future. */
export const PATCH = authedRoute(updateProductSchema, async ({ supabase, params, body }) => {
  await updateProduct(supabase, params.id, body)
  return NextResponse.json({ ok: true })
}, { role: 'owner' })

/** DELETE /api/products/[id] — hard delete. Blocked with 409 when a sale line or a tab
 *  line references the product (archive instead, to preserve history). */
export const DELETE = authedRoute(null, async ({ supabase, params }) => {
  await deleteProduct(supabase, params.id)
  return NextResponse.json({ ok: true })
}, { role: 'owner' })

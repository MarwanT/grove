import { NextResponse } from 'next/server'
import { authedRoute } from '@/lib/api/handlers'
import { updateProductSchema } from '@/lib/domain/products/schema'
import { updateProduct, deleteProduct } from '@/lib/domain/products/service'

/**
 * PATCH /api/products/[id] — partial update. Name / prices / category /
 * archived_at apply unconditionally; `bom` replaces the whole BOM (no in-use
 * lock — cost is snapshotted per batch/sale, so BOM edits only affect the
 * future). `cost_class` is immutable and not accepted.
 */
export const PATCH = authedRoute(updateProductSchema, async ({ supabase, params, body }) => {
  await updateProduct(supabase, params.id, body)
  return NextResponse.json({ ok: true })
}, { role: 'owner' })

/**
 * DELETE /api/products/[id] — hard delete. Blocked with 409 when any stock
 * movement references the product (archive instead, to preserve history).
 */
export const DELETE = authedRoute(null, async ({ supabase, params }) => {
  await deleteProduct(supabase, params.id)
  return NextResponse.json({ ok: true })
}, { role: 'owner' })

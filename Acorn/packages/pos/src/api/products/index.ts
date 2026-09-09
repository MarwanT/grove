import { NextResponse } from 'next/server'
import { authedRoute } from '../../server'
import { createProductSchema } from '../../core/products'
import { createProduct } from '../../core/products'

/** POST /api/products — create a product (auto-coded by sequence): a direct insert of the
 *  module's core fields. A host with a richer product model keeps its own write path. */
export const POST = authedRoute(createProductSchema, async ({ supabase, body }) => {
  const result = await createProduct(supabase, body)
  return NextResponse.json({ ok: true, ...result })
}, { role: 'owner' })

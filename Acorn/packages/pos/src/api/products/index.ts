import { NextResponse } from 'next/server'
import { authedRoute } from '../../server'
import { createProductSchema } from '../../core/products'
import { createProduct } from '../../core/products'

/**
 * POST /api/products — create a product (auto-coded by sequence) plus, for an
 * assembled product, its bill-of-materials. Both go through the create_product
 * RPC so the header + BOM insert is atomic.
 */
export const POST = authedRoute(createProductSchema, async ({ supabase, body }) => {
  const result = await createProduct(supabase, body)
  return NextResponse.json({ ok: true, ...result })
}, { role: 'owner' })

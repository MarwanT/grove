import { NextResponse } from 'next/server'
import { authedRoute } from '@/lib/api/handlers'
import { createDemandOrderSchema } from '@/lib/domain/orders/schema'
import { createDemandOrder } from '@/lib/domain/orders/service'

/**
 * POST /api/demand — register a demand order: a customer wants these products
 * (by an optional date). Planning-only: no product_movements are written; the
 * order feeds the "what to bake" reconciliation until fulfilled in Slice 4.
 */
export const POST = authedRoute(createDemandOrderSchema, async ({ supabase, body, user }) => {
  const result = await createDemandOrder(supabase, body, user.id)
  return NextResponse.json({ ok: true, ...result })
})

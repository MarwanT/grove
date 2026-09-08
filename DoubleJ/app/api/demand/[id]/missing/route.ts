import { NextResponse } from 'next/server'
import { authedRoute } from '@/lib/api/handlers'
import { markMissingSchema } from '@/lib/domain/orders/schema'
import { markItemsMissing } from '@/lib/domain/orders/service'

/**
 * POST /api/demand/[id]/missing — mark some of an order's lines unfulfilled
 * (a no-show, or a reserved loaf sold to a walk-in). Capped at each line's open
 * qty by the RPC; writes NO stock movement.
 */
export const POST = authedRoute(markMissingSchema, async ({ supabase, params, body }) => {
  const result = await markItemsMissing(supabase, params.id, body)
  return NextResponse.json({ ok: true, ...result })
})

import { NextResponse } from 'next/server'
import { authedRoute } from '@/lib/api/handlers'
import { markMissingSchema } from '@/lib/domain/orders/schema'
import { unmarkItemsMissing } from '@/lib/domain/orders/service'

/**
 * POST /api/demand/[id]/missing/undo — the decrement mirror of ./missing: restore
 * written-off quantities (a fat-tapped "mark unfulfilled", or the customer showed up
 * after all). Floor-clamped at 0 by the RPC; writes NO stock movement. Same payload
 * shape and the same count contract (a stale line id → 409, never silent success).
 */
export const POST = authedRoute(markMissingSchema, async ({ supabase, params, body }) => {
  const result = await unmarkItemsMissing(supabase, params.id, body)
  return NextResponse.json({ ok: true, ...result })
})

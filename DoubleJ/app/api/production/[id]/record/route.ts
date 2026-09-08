import { NextResponse } from 'next/server'
import { authedRoute } from '@/lib/api/handlers'
import { recordProductionSchema } from '@/lib/domain/production/schema'
import { recordProduction } from '@/lib/domain/production/service'

/**
 * POST /api/production/[id]/record — record what was actually baked. Each line is
 * the amount produced now (a delta); the finished-goods pool and per-batch cost
 * snapshot accumulate (append-only movements). Costs are computed server-side.
 */
export const POST = authedRoute(recordProductionSchema, async ({ supabase, params, body }) => {
  const result = await recordProduction(supabase, params.id, body)
  return NextResponse.json({ ok: true, ...result })
})

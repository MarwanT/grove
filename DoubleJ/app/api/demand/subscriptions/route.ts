import { NextResponse } from 'next/server'
import { authedRoute } from '@/lib/api/handlers'
import { pullSubscriptionsSchema } from '@/lib/domain/orders/schema'
import { pullSubscriptionsIntoDemand } from '@/lib/domain/orders/service'

/**
 * POST /api/demand/subscriptions — pull reviewed subscription cards into demand,
 * one demand order per customer group. Subscriptions with no mapped product are
 * filtered out client-side before sending.
 */
export const POST = authedRoute(pullSubscriptionsSchema, async ({ supabase, body, user }) => {
  const result = await pullSubscriptionsIntoDemand(supabase, body, user.id)
  return NextResponse.json({ ok: true, ...result })
})

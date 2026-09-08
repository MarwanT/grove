import { NextResponse } from 'next/server'
import { authedRoute } from '@/lib/api/handlers'
import { updateDemandOrderSchema } from '@/lib/domain/orders/schema'
import { updateDemandOrder, deleteDemandOrder } from '@/lib/domain/orders/service'

/**
 * PATCH /api/demand/[id] — edit a demand order: replace its lines and/or toggle
 * delivered / cancelled. Replacing `items` is rejected 409 once any line is
 * fulfilled (forward-safety for Slice 4). delivered/cancelled write no pool.
 */
export const PATCH = authedRoute(updateDemandOrderSchema, async ({ supabase, params, body }) => {
  await updateDemandOrder(supabase, params.id, body)
  return NextResponse.json({ ok: true })
})

/** DELETE /api/demand/[id] — discard a demand order (cascades order_items). */
export const DELETE = authedRoute(null, async ({ supabase, params }) => {
  await deleteDemandOrder(supabase, params.id)
  return NextResponse.json({ ok: true })
})

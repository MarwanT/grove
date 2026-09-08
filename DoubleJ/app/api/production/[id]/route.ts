import { NextResponse } from 'next/server'
import { authedRoute } from '@/lib/api/handlers'
import { updateBakePlanSchema } from '@/lib/domain/production/schema'
import { updateBakePlan, deleteBakePlan } from '@/lib/domain/production/service'

/**
 * PATCH /api/production/[id] — edit a bake plan (dates / note / the plan lines).
 * Replacing `items` is rejected with 409 once any line has been produced (the
 * plan is locked to keep the pool + cost snapshot honest).
 */
export const PATCH = authedRoute(updateBakePlanSchema, async ({ supabase, params, body }) => {
  await updateBakePlan(supabase, params.id, body)
  return NextResponse.json({ ok: true })
})

/**
 * DELETE /api/production/[id] — discard a bake plan. Blocked with 409 once
 * anything has been produced (movements exist).
 */
export const DELETE = authedRoute(null, async ({ supabase, params }) => {
  await deleteBakePlan(supabase, params.id)
  return NextResponse.json({ ok: true })
})

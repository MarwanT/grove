import { NextResponse } from 'next/server'
import { authedRoute } from '@/lib/api/handlers'
import { planBakeSchema } from '@/lib/domain/production/schema'
import { planBake } from '@/lib/domain/production/service'

/**
 * POST /api/production — plan a product-based bake: a bake date + the products
 * (produced only) and quantities you intend to bake. Recording production later
 * (`/api/production/[id]/record`) is what stocks the finished-goods pool.
 */
export const POST = authedRoute(planBakeSchema, async ({ supabase, body }) => {
  const result = await planBake(supabase, body)
  return NextResponse.json({ ok: true, ...result })
})

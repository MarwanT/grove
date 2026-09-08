import { NextResponse } from 'next/server'
import { authedRoute } from '@/lib/api/handlers'
import { stockAdjustmentSchema } from '@/lib/domain/inventory/schema'
import { recordAdjustment } from '@/lib/domain/inventory/movements'

/**
 * POST /api/inventory/adjustments — record one manual stock correction (a signed
 * movement) for a product. The only finished-goods movement writer in slice 1;
 * production and POS write movements through the same domain module in later slices.
 */
export const POST = authedRoute(stockAdjustmentSchema, async ({ supabase, body }) => {
  const movementId = await recordAdjustment(supabase, body)
  return NextResponse.json({ ok: true, movementId })
})

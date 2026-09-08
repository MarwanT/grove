import { NextResponse } from 'next/server'
import { z } from 'zod'
import { authedRoute } from '@/lib/api/handlers'
import { probePayment } from '@/lib/domain/tabs/service'

/**
 * GET /api/tabs/[id]/payments/[saleId] — was this payment recorded? Read-only.
 *
 * Serves the client's Resolve flow for a durable payment attempt whose response was lost:
 * the cashier must learn the truth without charging (a blind re-POST records the payment
 * if it never landed — that decision belongs to a human, not to a boot sequence).
 */
export const GET = authedRoute(null, async ({ supabase, params }) => {
  if (!z.string().uuid().safeParse(params.saleId).success) {
    return NextResponse.json({ error: 'Invalid sale id' }, { status: 400 })
  }
  const res = await probePayment(supabase, params.id, params.saleId)
  return NextResponse.json(res)
}, { invalidId: 'Invalid tab id' })

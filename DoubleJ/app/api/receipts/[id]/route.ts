import { NextResponse } from 'next/server'
import { authedRoute } from '@/lib/api/handlers'
import { deleteReceipt } from '@/lib/services/receipts'

/** DELETE /api/receipts/[id] — hard-delete a receipt; its line items cascade. */
export const DELETE = authedRoute(null, async ({ supabase, params }) => {
  await deleteReceipt(supabase, params.id)
  return NextResponse.json({ ok: true })
}, { role: 'owner' })

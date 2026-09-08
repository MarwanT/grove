import { NextResponse } from 'next/server'
import { authedRoute } from '@/lib/api/handlers'
import { updateReceiptItemRemainingSchema } from '@/lib/validators/receipts'
import { updateItemRemaining, deleteReceiptItem } from '@/lib/services/receipts'

export const PATCH = authedRoute(updateReceiptItemRemainingSchema, async ({ supabase, params, body }) => {
  await updateItemRemaining(supabase, params.itemId, body.remaining)
  return NextResponse.json({ ok: true })
}, { role: 'owner' })

export const DELETE = authedRoute(null, async ({ supabase, params }) => {
  await deleteReceiptItem(supabase, params.itemId)
  return NextResponse.json({ ok: true })
}, { role: 'owner' })

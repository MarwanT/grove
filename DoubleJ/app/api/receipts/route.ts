import { NextResponse } from 'next/server'
import { authedRoute } from '@/lib/api/handlers'
import { createReceiptSchema } from '@/lib/validators/receipts'
import { createReceipt } from '@/lib/services/receipts'

export const POST = authedRoute(createReceiptSchema, async ({ supabase, body }) => {
  const result = await createReceipt(supabase, body)
  return NextResponse.json({ ok: true, ...result })
}, { role: 'owner' })

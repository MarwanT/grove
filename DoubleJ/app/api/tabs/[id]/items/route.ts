import { NextResponse } from 'next/server'
import { authedRoute } from '@/lib/api/handlers'
import { addTabItemSchema } from '@acorn/pos/core/tabs'
import { addOrIncrementItem } from '@acorn/pos/core/tabs'

/** POST /api/tabs/[id]/items — add a product to the tab (or bump its qty). */
export const POST = authedRoute(addTabItemSchema, async ({ supabase, params, body }) => {
  await addOrIncrementItem(supabase, params.id, body)
  return NextResponse.json({ ok: true })
})

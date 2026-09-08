import { NextResponse } from 'next/server'
import { authedRoute } from '../../server'
import { addTabItemSchema } from '../../core/tabs'
import { addOrIncrementItem } from '../../core/tabs'

/** POST /api/tabs/[id]/items — add a product to the tab (or bump its qty). */
export const POST = authedRoute(addTabItemSchema, async ({ supabase, params, body }) => {
  await addOrIncrementItem(supabase, params.id, body)
  return NextResponse.json({ ok: true })
})

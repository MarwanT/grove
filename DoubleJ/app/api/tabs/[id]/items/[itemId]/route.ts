import { NextResponse } from 'next/server'
import { authedRoute } from '@/lib/api/handlers'
import { updateTabItemSchema } from '@/lib/domain/tabs/schema'
import { updateItem, removeItem } from '@/lib/domain/tabs/service'

/** PATCH /api/tabs/[id]/items/[itemId] — change a line's qty or price. */
export const PATCH = authedRoute(updateTabItemSchema, async ({ supabase, params, body }) => {
  await updateItem(supabase, params.id, params.itemId, body)
  return NextResponse.json({ ok: true })
})

/** DELETE /api/tabs/[id]/items/[itemId] — void a line off an open tab. */
export const DELETE = authedRoute(null, async ({ supabase, params }) => {
  await removeItem(supabase, params.id, params.itemId)
  return NextResponse.json({ ok: true })
})

import { NextResponse } from 'next/server'
import { authedRoute } from '@/lib/api/handlers'
import { updateTabSchema } from '@/lib/domain/tabs/schema'
import { updateTab } from '@/lib/domain/tabs/service'

/** PATCH /api/tabs/[id] — rename, set a note, or cancel (→ void) an open tab. */
export const PATCH = authedRoute(updateTabSchema, async ({ supabase, params, body }) => {
  await updateTab(supabase, params.id, body)
  return NextResponse.json({ ok: true })
})

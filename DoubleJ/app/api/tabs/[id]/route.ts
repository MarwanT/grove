import { NextResponse } from 'next/server'
import { authedRoute } from '@acorn/pos/server'
import { updateTabSchema } from '@acorn/pos/core/tabs'
import { updateTab } from '@acorn/pos/core/tabs'

/** PATCH /api/tabs/[id] — rename, set a note, or cancel (→ void) an open tab. */
export const PATCH = authedRoute(updateTabSchema, async ({ supabase, params, body }) => {
  await updateTab(supabase, params.id, body)
  return NextResponse.json({ ok: true })
})

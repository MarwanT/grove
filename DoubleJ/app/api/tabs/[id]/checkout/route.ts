import { NextResponse } from 'next/server'
import { authedRoute } from '@/lib/api/handlers'
import { checkoutTabSchema } from '@/lib/domain/tabs/schema'
import { checkoutTab } from '@/lib/domain/tabs/service'

/** POST /api/tabs/[id]/checkout — post one sale for the tab's items and close it. */
export const POST = authedRoute(checkoutTabSchema, async ({ supabase, params, body }) => {
  const result = await checkoutTab(supabase, params.id, body)
  return NextResponse.json({ ok: true, ...result })
})

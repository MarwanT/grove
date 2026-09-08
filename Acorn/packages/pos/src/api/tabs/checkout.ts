import { NextResponse } from 'next/server'
import { authedRoute } from '../../server'
import { checkoutTabSchema } from '../../core/tabs'
import { checkoutTab } from '../../core/tabs'

/** POST /api/tabs/[id]/checkout — post one sale for the tab's items and close it. */
export const POST = authedRoute(checkoutTabSchema, async ({ supabase, params, body, ports }) => {
  const result = await checkoutTab(supabase, params.id, body, ports)
  return NextResponse.json({ ok: true, ...result })
})

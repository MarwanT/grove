import { NextResponse } from 'next/server'
import { authedRoute } from '@/lib/api/handlers'
import { openTabSchema } from '@/lib/domain/tabs/schema'
import { openTab, listOpenTabs } from '@/lib/domain/tabs/service'

/**
 * GET /api/tabs — the open tabs, for the board's offline reconcile.
 *
 * This exists so reconcile has a payload it can TRUST. It used to read the same list out
 * of the RSC payload, which Next replays from its router cache on back-navigation and the
 * service worker can serve staler still — so hydrateTabs was reconciling against a list
 * that was routinely minutes old, and needed a guard to guess whether it was. A plain
 * fetch is cached by neither (sw.js never intercepts /api/*), so the list is always
 * current and there is nothing to guess. Cashier-reachable: the POS cannot boot without it.
 */
export const GET = authedRoute(null, async ({ supabase }) => {
  return NextResponse.json(await listOpenTabs(supabase))
})

/** POST /api/tabs — open a tab for a table (labeled by table number or guest name). */
export const POST = authedRoute(openTabSchema, async ({ supabase, body }) => {
  const result = await openTab(supabase, body)
  return NextResponse.json({ ok: true, ...result })
})

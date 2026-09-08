import { NextResponse } from 'next/server'
import { authedRoute } from '../../server'
import { payTabItemsSchema } from '../../core/tabs'
import { payTabItems } from '../../core/tabs'

/**
 * POST /api/tabs/[id]/pay — split a bill: pay a subset of the tab's items now. Posts one
 * sale (tagged to the tab) for the selected lines and removes those quantities; the tab
 * closes when empty. COGS + prices are computed server-side from the tab.
 */
export const POST = authedRoute(payTabItemsSchema, async ({ supabase, params, body, ports }) => {
  const { saleId, tabClosed, alreadyRecorded } = await payTabItems(supabase, params.id, body, ports)
  return NextResponse.json({ saleId, tabClosed, alreadyRecorded })
}, { invalidId: 'Invalid tab id' })

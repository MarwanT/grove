import { NextResponse } from 'next/server'
import { authedRoute } from '../../server'
import { reopenTab } from '../../core/tabs'

/** POST /api/tabs/[id]/reopen — supersede the tab's live sale (reverse its revenue and tip
 *  ledger rows) and return the tab to editable, so it can be corrected and re-checked-out.
 *  Idempotent (no-op if the tab isn't a closed tab with a live sale). */
export const POST = authedRoute(null, async ({ supabase, params }) => {
  await reopenTab(supabase, params.id)
  return NextResponse.json({ ok: true })
}, { invalidId: 'Invalid tab id' })

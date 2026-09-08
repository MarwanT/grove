import { NextResponse } from 'next/server'
import { authedRoute } from '@/lib/api/handlers'
import { closeDaySchema } from '@/lib/domain/ledger/schema'
import { closeDay, LedgerServiceError } from '@/lib/domain/ledger/service'

/**
 * POST /api/day-closes — close a business day and reconcile the drawer.
 *
 * Expected takings and the variance are computed server-side from the ledger; the
 * client only supplies what was physically counted. Refuses while any tab is open,
 * and refuses a non-zero variance without an explanation.
 */
export const POST = authedRoute(closeDaySchema, async ({ supabase, body, user }) => {
  try {
    const result = await closeDay(supabase, body, user.id)
    return NextResponse.json({ ok: true, ...result })
  } catch (e) {
    if (e instanceof LedgerServiceError) {
      return NextResponse.json({ error: e.message }, { status: e.status })
    }
    throw e
  }
})

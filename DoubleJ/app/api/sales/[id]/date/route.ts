import { NextResponse } from 'next/server'
import { z } from 'zod'
import { authedRoute } from '@/lib/api/handlers'

/* eslint-disable @typescript-eslint/no-explicit-any */

const schema = z.object({ occurredAt: z.string().datetime() })

/**
 * PATCH /api/sales/[id]/date — re-date an already-recorded sale (a forgotten backdate,
 * or a correction). Delegates to amend_sale_date, which moves the sale, its ledger
 * entries (revenue + tip), and — for a tab sale — the tab's close day so history stays
 * aligned. Movement dates are left as-is (they carry no sale_id).
 */
export const PATCH = authedRoute(schema, async ({ supabase, params, body }) => {
  const { error } = await (supabase as any)
    .rpc('amend_sale_date', { p_sale_id: params.id, p_occurred_at: body.occurredAt })
  if (error) {
    // amend_sale_date raises 'Sale % not found' → 404; don't leak raw driver errors otherwise.
    const notFound = /not found/i.test(error.message ?? '')
    return NextResponse.json(
      { error: notFound ? 'Sale not found' : 'Could not update the date' },
      { status: notFound ? 404 : 500 },
    )
  }

  return NextResponse.json({ ok: true })
}, { invalidId: 'Invalid sale id', role: 'owner' })

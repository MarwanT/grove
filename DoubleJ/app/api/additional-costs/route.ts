import { NextResponse } from 'next/server'
import { authedRoute } from '@/lib/api/handlers'
import { createAdditionalCostSchema } from '@/lib/validators/additionalCosts'

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * POST /api/additional-costs — create an overhead line.
 *
 * Previously written straight from the browser with the user's Supabase client. Moved
 * server-side for RBAC step 3 (docs/rbac-2026-08-10.md) so the cost model is not
 * reachable from a browser session at all.
 */
export const POST = authedRoute(createAdditionalCostSchema, async ({ supabase, body }) => {
  const { data, error } = await (supabase as any)
    .from('additional_costs')
    .insert({
      label:           body.label,
      amount_per_loaf: body.amountPerLoaf,
      displayed:       body.displayed,
      role:            body.role,
    })
    .select('id, label, amount_per_loaf, displayed, role')
    .single()

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true, row: data })
}, { role: 'owner' })

import { NextResponse } from 'next/server'
import { authedRoute } from '@/lib/api/handlers'
import { updateAdditionalCostSchema } from '@/lib/validators/additionalCosts'

/* eslint-disable @typescript-eslint/no-explicit-any */

/** PATCH /api/additional-costs/[id] — edit one overhead line. */
export const PATCH = authedRoute(updateAdditionalCostSchema, async ({ supabase, body, params }) => {
  // Only the supplied keys are written, so a partial edit never blanks a sibling field.
  const fields: Record<string, unknown> = {}
  if (body.label         !== undefined) fields.label           = body.label
  if (body.amountPerLoaf !== undefined) fields.amount_per_loaf = body.amountPerLoaf
  if (body.displayed     !== undefined) fields.displayed       = body.displayed
  if (body.role          !== undefined) fields.role            = body.role

  const { data, error } = await (supabase as any)
    .from('additional_costs').update(fields).eq('id', params.id)
    .select('id, label, amount_per_loaf, displayed, role').maybeSingle()

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (!data)  return NextResponse.json({ error: 'Cost not found' }, { status: 404 })
  return NextResponse.json({ ok: true, row: data })
}, { invalidId: 'Invalid cost id', role: 'owner' })

/**
 * DELETE /api/additional-costs/[id]. Historical snapshots are unaffected — cost is
 * copied onto each bread at creation, never read back through this table.
 */
export const DELETE = authedRoute(null, async ({ supabase, params }) => {
  const { error } = await (supabase as any).from('additional_costs').delete().eq('id', params.id)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}, { invalidId: 'Invalid cost id', role: 'owner' })

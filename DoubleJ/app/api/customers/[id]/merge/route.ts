import { NextResponse } from 'next/server'
import { authedRoute } from '@/lib/api/handlers'
import { mergeCustomersSchema } from '@/lib/validators/customers'

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * POST /api/customers/[id]/merge — consolidate the source customer
 * (`id`) into `targetId`. All retargeting + archiving happens in the
 * `merge_customers` Postgres function so a partial failure can't leave
 * the orders + subscriptions half-moved.
 *
 * The route's job is to deliver friendly preflight errors. The RPC
 * also re-validates and is authoritative.
 */
export const POST = authedRoute(mergeCustomersSchema, async ({ supabase, params, body }) => {
  const { id } = params
  if (id === body.targetId) {
    return NextResponse.json({ error: 'Source and target must differ' }, { status: 400 })
  }

  const { data: bothRows } = await (supabase as any)
    .from('customers').select('id, archived_at').in('id', [id, body.targetId]) as {
      data: Array<{ id: string; archived_at: string | null }> | null
    }
  const source = (bothRows ?? []).find(r => r.id === id)
  const target = (bothRows ?? []).find(r => r.id === body.targetId)
  if (!source) return NextResponse.json({ error: 'Source customer not found' }, { status: 404 })
  if (!target) return NextResponse.json({ error: 'Target customer not found' }, { status: 404 })
  if (source.archived_at) {
    return NextResponse.json({ error: 'Source customer is already archived' }, { status: 400 })
  }
  if (target.archived_at) {
    return NextResponse.json({ error: 'Target customer is archived — pick an active one' }, { status: 400 })
  }

  const { data, error: rpcErr } = await (supabase as any).rpc('merge_customers', {
    p_source_id:     id,
    p_target_id:     body.targetId,
    p_field_updates: body.fields,
  })
  if (rpcErr) return NextResponse.json({ error: rpcErr.message }, { status: 500 })

  const result = Array.isArray(data) ? data[0] : data
  return NextResponse.json({
    ok:           true,
    targetId:     body.targetId,
    ordersMoved:  result?.orders_moved ?? 0,
    subsMoved:    result?.subs_moved   ?? 0,
  })
}, { role: 'owner' })

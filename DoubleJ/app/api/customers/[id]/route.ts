import { NextResponse } from 'next/server'
import { authedRoute } from '@/lib/api/handlers'
import { updateCustomerSchema } from '@/lib/validators/customers'

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * GET /api/customers/[id] — one customer's mergeable fields.
 *
 * Added for RBAC step 3 (docs/rbac-2026-08-10.md): the merge dialog used to select
 * this straight from the browser with the user's Supabase client, which is exactly the
 * direct table access the role work is removing.
 */
export const GET = authedRoute(null, async ({ supabase, params }) => {
  const { data, error } = await (supabase as any)
    .from('customers')
    .select('id, code, name, phone, email, address, notes, kind')
    .eq('id', params.id)
    .maybeSingle()
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (!data)  return NextResponse.json({ error: 'Customer not found' }, { status: 404 })

  return NextResponse.json({ customer: data })
}, { invalidId: 'Invalid customer id', role: 'owner' })

/**
 * PATCH /api/customers/[id] — partial update of name / phone / notes / kind.
 * Only the keys present in the body are touched.
 */
export const PATCH = authedRoute(updateCustomerSchema, async ({ supabase, params, body }) => {
  const { data, error } = await (supabase as any)
    .from('customers')
    .update(body)
    .eq('id', params.id)
    .select('id, code, name, phone, email, address, notes, kind, archived_at, merged_into')
    .maybeSingle()
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (!data)  return NextResponse.json({ error: 'Customer not found' }, { status: 404 })

  return NextResponse.json({ customer: data })
}, { role: 'owner' })

/**
 * DELETE /api/customers/[id] — hard delete a customer.
 *
 * Only succeeds when the customer has zero orders AND zero
 * subscriptions. Otherwise returns 409 so the UI can suggest the
 * archive route instead (history would otherwise either disappear via
 * the subscriptions CASCADE or end up orphaned via the
 * `orders.customer_id ON DELETE SET NULL`).
 */
export const DELETE = authedRoute(null, async ({ supabase, params }) => {
  const [ordersRes, subsRes] = await Promise.all([
    (supabase as any).from('orders').select('id', { count: 'exact', head: true }).eq('customer_id', params.id),
    (supabase as any).from('customer_subscriptions').select('id', { count: 'exact', head: true }).eq('customer_id', params.id),
  ])
  const orderCount = (ordersRes.count ?? 0) as number
  const subCount   = (subsRes.count   ?? 0) as number
  if (orderCount > 0 || subCount > 0) {
    return NextResponse.json({
      error:
        `Customer has ${orderCount} order${orderCount === 1 ? '' : 's'} and `
        + `${subCount} subscription${subCount === 1 ? '' : 's'} — archive instead.`,
      orderCount, subCount,
    }, { status: 409 })
  }

  const { error: deleteErr } = await (supabase as any)
    .from('customers').delete().eq('id', params.id)
  if (deleteErr) return NextResponse.json({ error: deleteErr.message }, { status: 500 })

  return NextResponse.json({ ok: true })
}, { role: 'owner' })

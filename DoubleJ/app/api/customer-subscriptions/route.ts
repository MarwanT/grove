import { NextResponse } from 'next/server'
import { authedRoute } from '@/lib/api/handlers'
import { createSubscriptionSchema } from '@/lib/validators/customerSubscriptions'

/* eslint-disable @typescript-eslint/no-explicit-any */

const SELECT =
  'id, customer_id, default_type, default_flour_composition_id, default_recipe_id, ' +
  'default_product_id, default_quantity, active, note'


/**
 * POST /api/customer-subscriptions — add a standing-order line for a customer.
 *
 * Moved off the browser client for RBAC step 3 (docs/rbac-2026-08-10.md).
 * Subscriptions are active, not legacy — weekly standing-order customers still rely
 * on them (assessment-2026-07-14 §11.6).
 */
export const POST = authedRoute(createSubscriptionSchema, async ({ supabase, body }) => {
  const { data, error } = await (supabase as any)
    .from('customer_subscriptions')
    .insert({
      customer_id:      body.customerId,
      default_quantity: body.defaultQuantity,
      active:           body.active,
    })
    .select(SELECT)
    .single()

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true, line: data })
}, { role: 'owner' })

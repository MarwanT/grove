import { NextResponse } from 'next/server'
import { authedRoute } from '@/lib/api/handlers'
import { updateSubscriptionSchema } from '@/lib/validators/customerSubscriptions'

/* eslint-disable @typescript-eslint/no-explicit-any */

const SELECT =
  'id, customer_id, default_type, default_flour_composition_id, default_recipe_id, ' +
  'default_product_id, default_quantity, active, note'


/** PATCH /api/customer-subscriptions/[id] — edit one standing-order line. */
export const PATCH = authedRoute(updateSubscriptionSchema, async ({ supabase, body, params }) => {
  // Explicit key mapping so a partial edit never blanks a sibling column. `null` is a
  // meaningful value here (clearing a default), so test for `undefined`, not falsiness.
  const fields: Record<string, unknown> = {}
  if (body.defaultType               !== undefined) fields.default_type                  = body.defaultType
  if (body.defaultFlourCompositionId !== undefined) fields.default_flour_composition_id  = body.defaultFlourCompositionId
  if (body.defaultRecipeId           !== undefined) fields.default_recipe_id             = body.defaultRecipeId
  if (body.defaultProductId          !== undefined) fields.default_product_id            = body.defaultProductId
  if (body.defaultQuantity           !== undefined) fields.default_quantity              = body.defaultQuantity
  if (body.active                    !== undefined) fields.active                        = body.active
  if (body.note                      !== undefined) fields.note                          = body.note

  const { data, error } = await (supabase as any)
    .from('customer_subscriptions').update(fields).eq('id', params.id)
    .select(SELECT).maybeSingle()

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (!data)  return NextResponse.json({ error: 'Subscription line not found' }, { status: 404 })
  return NextResponse.json({ ok: true, line: data })
}, { invalidId: 'Invalid subscription id', role: 'owner' })

/** DELETE /api/customer-subscriptions/[id]. */
export const DELETE = authedRoute(null, async ({ supabase, params }) => {
  const { error } = await (supabase as any)
    .from('customer_subscriptions').delete().eq('id', params.id)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}, { invalidId: 'Invalid subscription id', role: 'owner' })

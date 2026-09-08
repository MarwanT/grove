import { NextResponse } from 'next/server'
import { authedRoute } from '@/lib/api/handlers'
import { createCustomerSchema } from '@/lib/validators/customers'

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * POST /api/customers — create a customer.
 *
 * The inline create from /orders/new and /bakes/new defaults `kind` to
 * 'individual'. The Settings UI is the place to assign internal /
 * wholesale / staff kinds explicitly, and to fill in email + address.
 */
export const POST = authedRoute(createCustomerSchema, async ({ supabase, body }) => {
  const { data, error } = await (supabase as any)
    .from('customers')
    .insert({
      name:    body.name,
      phone:   body.phone   ?? null,
      email:   body.email   ?? null,
      address: body.address ?? null,
      notes:   body.notes   ?? null,
      kind:    body.kind    ?? 'individual',
    })
    .select('id, code, name, phone, email, address, notes, kind, archived_at, merged_into')
    .single()
  if (error) throw new Error(error.message)

  return NextResponse.json({ customer: data })
})

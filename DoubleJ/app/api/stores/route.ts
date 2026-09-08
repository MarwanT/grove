import { NextResponse } from 'next/server'
import { authedRoute } from '@/lib/api/handlers'
import { createStoreSchema } from '@/lib/validators/stores'

export const POST = authedRoute(createStoreSchema, async ({ supabase, body }) => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any)
    .from('stores')
    .insert({ name: body.name })
    .select('id, code, name, archived_at')
    .single()
  if (error) {
    const status = error.code === '23505' ? 409 : 500
    return NextResponse.json({ error: error.message }, { status })
  }
  return NextResponse.json({ ok: true, store: data })
}, { role: 'owner' })

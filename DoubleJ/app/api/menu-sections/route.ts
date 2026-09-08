import { NextResponse } from 'next/server'
import { authedRoute } from '@/lib/api/handlers'
import { createMenuSectionSchema } from '@/lib/validators/menuSections'

export const POST = authedRoute(createMenuSectionSchema, async ({ supabase, body }) => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any)
    .from('menu_sections')
    .insert({ name: body.name, sort_order: body.sort_order ?? 0 })
    .select('id, code, name, sort_order, archived_at')
    .single()
  if (error) {
    const status = error.code === '23505' ? 409 : 500
    return NextResponse.json({ error: error.message }, { status })
  }
  return NextResponse.json({ ok: true, section: data })
}, { role: 'owner' })

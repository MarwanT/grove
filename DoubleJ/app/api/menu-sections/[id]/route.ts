import { NextResponse } from 'next/server'
import { authedRoute } from '@/lib/api/handlers'
import { updateMenuSectionSchema } from '@/lib/validators/menuSections'

export const PATCH = authedRoute(updateMenuSectionSchema, async ({ supabase, params, body }) => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any)
    .from('menu_sections')
    .update(body)
    .eq('id', params.id)
    .select('id, code, name, sort_order, archived_at')
    .single()
  if (error) {
    // PGRST116 = "no rows returned" — the id doesn't exist.
    if (error.code === 'PGRST116') {
      return NextResponse.json({ error: 'Menu section not found' }, { status: 404 })
    }
    const status = error.code === '23505' ? 409 : 500
    return NextResponse.json({ error: error.message }, { status })
  }
  return NextResponse.json({ ok: true, section: data })
}, { role: 'owner' })

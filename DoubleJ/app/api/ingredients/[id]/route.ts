import { NextResponse } from 'next/server'
import { authedRoute } from '@/lib/api/handlers'
import { updateIngredientSchema } from '@/lib/validators/ingredients'

export const PATCH = authedRoute(updateIngredientSchema, async ({ supabase, params, body }) => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (supabase as any)
    .from('ingredients')
    .update(body)
    .eq('id', params.id)
    .select('id')
    .single()
  if (error) {
    // PGRST116 = "no rows returned" — the eq filter matched nothing, so
    // the id doesn't exist. Map to 404 instead of silently returning 200.
    if (error.code === 'PGRST116') {
      return NextResponse.json({ error: 'Ingredient not found' }, { status: 404 })
    }
    const status = error.code === '23505' ? 409 : 500
    return NextResponse.json({ error: error.message }, { status })
  }
  return NextResponse.json({ ok: true })
}, { role: 'owner' })

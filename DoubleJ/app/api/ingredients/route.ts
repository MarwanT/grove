import { NextResponse } from 'next/server'
import { authedRoute } from '@/lib/api/handlers'
import { createIngredientSchema } from '@/lib/validators/ingredients'

export const POST = authedRoute(createIngredientSchema, async ({ supabase, body }) => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any)
    .from('ingredients')
    .insert({ name: body.name })
    .select('id, name, low_stock_threshold_g')
    .single()
  if (error) {
    const status = error.code === '23505' ? 409 : 500
    return NextResponse.json({ error: error.message }, { status })
  }
  return NextResponse.json({ ok: true, ingredient: data })
}, { role: 'owner' })

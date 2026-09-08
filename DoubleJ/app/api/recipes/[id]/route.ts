import { NextResponse } from 'next/server'
import { authedRoute } from '@/lib/api/handlers'
import { updateRecipeSchema } from '@/lib/validators/recipes'

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * PATCH /api/recipes/[id] — partial update.
 *
 * - `name`, `default_price`, `wholesale_price`, `archived_at`: scalar
 *   fields, applied directly.
 * - `parts`: routes through the `replace_recipe_parts` RPC, which
 *   replaces the ingredient set wholesale. There is no in-use lock — at
 *   production the ingredient COST (computed from the parts' grams) is
 *   snapshotted onto bake_items, so a parts edit only affects FUTURE
 *   bakes, never recorded ones.
 */
export const PATCH = authedRoute(updateRecipeSchema, async ({ supabase, params, body }) => {
  if (body.parts !== undefined) {
    // replace_recipe_parts always replaces the set (no in-use lock — see the
    // route doc); it returns 0, so only a transport error matters here.
    const { error: rpcErr } = await (supabase as any).rpc('replace_recipe_parts', {
      p_recipe_id: params.id,
      p_parts:     body.parts,
    })
    if (rpcErr) return NextResponse.json({ error: rpcErr.message }, { status: 500 })
  }

  const scalarUpdate: Record<string, unknown> = {}
  if (body.name            !== undefined) scalarUpdate.name            = body.name
  if (body.default_price   !== undefined) scalarUpdate.default_price   = body.default_price
  if (body.wholesale_price !== undefined) scalarUpdate.wholesale_price = body.wholesale_price
  if (body.archived_at     !== undefined) scalarUpdate.archived_at     = body.archived_at

  if (Object.keys(scalarUpdate).length > 0) {
    const { error: updateErr } = await (supabase as any)
      .from('recipes').update(scalarUpdate).eq('id', params.id)
    if (updateErr) return NextResponse.json({ error: updateErr.message }, { status: 500 })
  }

  const { data: recipe, error: fetchErr } = await (supabase as any)
    .from('recipes')
    .select('id, code, name, default_price, wholesale_price, archived_at')
    .eq('id', params.id)
    .maybeSingle()
  if (fetchErr) return NextResponse.json({ error: fetchErr.message }, { status: 500 })
  if (!recipe)  return NextResponse.json({ error: 'Recipe not found' }, { status: 404 })

  return NextResponse.json({ recipe })
}, { role: 'owner' })

/**
 * DELETE /api/recipes/[id] — hard delete a recipe (cascades through
 * recipe_parts). Blocked with a 409 when any product references it,
 * since products.recipe_id is ON DELETE SET NULL and deleting would
 * silently erase the link. The UI suggests archiving instead.
 */
export const DELETE = authedRoute(null, async ({ supabase, params }) => {
  const { count } = await (supabase as any)
    .from('products').select('id', { count: 'exact', head: true }).eq('recipe_id', params.id)
  const inUse = (count ?? 0) as number
  if (inUse > 0) {
    return NextResponse.json({
      error: `Recipe is used by ${inUse} product${inUse === 1 ? '' : 's'} — archive instead.`,
      inUseCount: inUse,
    }, { status: 409 })
  }

  const { error: deleteErr } = await (supabase as any)
    .from('recipes').delete().eq('id', params.id)
  if (deleteErr) return NextResponse.json({ error: deleteErr.message }, { status: 500 })

  return NextResponse.json({ ok: true })
}, { role: 'owner' })

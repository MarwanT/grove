import { NextResponse } from 'next/server'
import { authedRoute } from '@/lib/api/handlers'
import { updateFlourCompositionSchema } from '@/lib/validators/flourCompositions'

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * PATCH /api/flour-compositions/[id] — partial update.
 * - name + archived_at: always editable.
 * - parts: through the replace_flour_composition_parts RPC, which always
 *   replaces the set and returns 0 — the in-use lock went with the legacy
 *   retirement (costs are snapshotted at consumption, so edits only affect
 *   future bakes). The 409 below belongs to DELETE, not this path.
 */
export const PATCH = authedRoute(updateFlourCompositionSchema, async ({ supabase, params, body }) => {
  if (body.parts !== undefined) {
    // replace_flour_composition_parts always replaces the set (no in-use lock); at
    // production the ingredient cost (computed from those grams) is snapshotted onto
    // bake_items, so edits only affect future bakes.
    const { error: rpcErr } = await (supabase as any).rpc('replace_flour_composition_parts', {
      p_flour_composition_id: params.id,
      p_parts:                body.parts,
    })
    if (rpcErr) return NextResponse.json({ error: rpcErr.message }, { status: 500 })
  }

  const scalarUpdate: Record<string, unknown> = {}
  if (body.name        !== undefined) scalarUpdate.name        = body.name
  if (body.archived_at !== undefined) scalarUpdate.archived_at = body.archived_at

  if (Object.keys(scalarUpdate).length > 0) {
    const { error: updateErr } = await (supabase as any)
      .from('flour_compositions').update(scalarUpdate).eq('id', params.id)
    if (updateErr) return NextResponse.json({ error: updateErr.message }, { status: 500 })
  }

  const { data: fc, error: fetchErr } = await (supabase as any)
    .from('flour_compositions')
    .select('id, code, name, archived_at')
    .eq('id', params.id)
    .maybeSingle()
  if (fetchErr) return NextResponse.json({ error: fetchErr.message }, { status: 500 })
  if (!fc)      return NextResponse.json({ error: 'Composition not found' }, { status: 404 })

  return NextResponse.json({ flourComposition: fc })
}, { role: 'owner' })

/**
 * DELETE /api/flour-compositions/[id] — hard delete a composition
 * (cascades through flour_composition_parts). Blocked with a 409 when
 * any product references it, since products.flour_composition_id is
 * ON DELETE SET NULL and deleting would silently erase the link.
 */
export const DELETE = authedRoute(null, async ({ supabase, params }) => {
  const { count } = await (supabase as any)
    .from('products').select('id', { count: 'exact', head: true }).eq('flour_composition_id', params.id)
  const inUse = (count ?? 0) as number
  if (inUse > 0) {
    return NextResponse.json({
      error: `Composition is used by ${inUse} product${inUse === 1 ? '' : 's'} — archive instead.`,
      inUseCount: inUse,
    }, { status: 409 })
  }

  const { error: deleteErr } = await (supabase as any)
    .from('flour_compositions').delete().eq('id', params.id)
  if (deleteErr) return NextResponse.json({ error: deleteErr.message }, { status: 500 })

  return NextResponse.json({ ok: true })
}, { role: 'owner' })

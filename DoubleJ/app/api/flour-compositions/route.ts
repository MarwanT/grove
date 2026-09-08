import { NextResponse } from 'next/server'
import { authedRoute } from '@/lib/api/handlers'
import { createFlourCompositionSchema } from '@/lib/validators/flourCompositions'

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * POST /api/flour-compositions — create + initial parts. Mirrors
 * /api/recipes POST: scalar row first, then parts via the RPC (which
 * replaces the set wholesale — no in-use lock).
 */
export const POST = authedRoute(createFlourCompositionSchema, async ({ supabase, body }) => {
  const { data: fc, error } = await (supabase as any)
    .from('flour_compositions')
    .insert({ name: body.name })
    .select('id, code, name, archived_at')
    .single()
  if (error) throw new Error(error.message)

  if (body.parts.length > 0) {
    const { error: rpcErr } = await (supabase as any).rpc('replace_flour_composition_parts', {
      p_flour_composition_id: fc.id,
      p_parts:                body.parts,
    })
    // Mirror /api/recipes POST: if the parts insert fails, roll the
    // shell back; surface a manual-cleanup hint if rollback also fails.
    if (rpcErr) {
      const { error: rollbackErr } = await (supabase as any)
        .from('flour_compositions').delete().eq('id', fc.id)
      if (rollbackErr) {
        console.error('[POST /api/flour-compositions] shell rollback failed', {
          flourCompositionId: fc.id, rpcErr: rpcErr.message, rollbackErr: rollbackErr.message,
        })
        throw new Error(
          `parts insert: ${rpcErr.message}. Rollback of the composition shell also failed `
          + `(${rollbackErr.message}); composition ${fc.id} may need manual cleanup.`,
        )
      }
      throw new Error(`parts insert: ${rpcErr.message}`)
    }
  }

  return NextResponse.json({ flourComposition: fc })
}, { role: 'owner' })

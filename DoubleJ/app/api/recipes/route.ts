import { NextResponse } from 'next/server'
import { authedRoute } from '@/lib/api/handlers'
import { createRecipeSchema } from '@/lib/validators/recipes'

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * POST /api/recipes — create a recipe (auto-coded by sequence) plus its
 * initial parts list. Parts go through the same RPC used for updates so
 * the insert path stays consistent; a brand-new recipe has zero breads
 * so the in-use check always returns 0.
 */
export const POST = authedRoute(createRecipeSchema, async ({ supabase, body }) => {
  const { data: recipe, error } = await (supabase as any)
    .from('recipes')
    .insert({
      name:            body.name,
      default_price:   body.default_price   ?? null,
      wholesale_price: body.wholesale_price ?? null,
    })
    .select('id, code, name, default_price, wholesale_price, archived_at')
    .single()
  if (error) throw new Error(error.message)

  if (body.parts.length > 0) {
    const { error: rpcErr } = await (supabase as any).rpc('replace_recipe_parts', {
      p_recipe_id: recipe.id,
      p_parts:     body.parts,
    })
    // If the parts insert fails, roll the recipe shell back so the user
    // can retry from a clean state. If the rollback delete ALSO fails,
    // log both and surface a manual-cleanup hint with the dangling id
    // — we never want to silently leave an orphan.
    if (rpcErr) {
      const { error: rollbackErr } = await (supabase as any)
        .from('recipes').delete().eq('id', recipe.id)
      if (rollbackErr) {
        console.error('[POST /api/recipes] shell rollback failed', {
          recipeId: recipe.id, rpcErr: rpcErr.message, rollbackErr: rollbackErr.message,
        })
        throw new Error(
          `parts insert: ${rpcErr.message}. Rollback of the recipe shell also failed `
          + `(${rollbackErr.message}); recipe ${recipe.id} may need manual cleanup.`,
        )
      }
      throw new Error(`parts insert: ${rpcErr.message}`)
    }
  }

  return NextResponse.json({ recipe })
}, { role: 'owner' })

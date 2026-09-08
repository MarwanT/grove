import Link from 'next/link'
import { ChevronLeft } from 'lucide-react'
import { createAdminClient } from '@/lib/supabase-admin'
import RecipeList, { type RecipeRow, type IngredientRow } from './RecipeList'
import { requireOwner } from '@/lib/auth/guard'

/* eslint-disable @typescript-eslint/no-explicit-any */

export default async function RecipesSettingsPage() {
  await requireOwner()
  const supabase = createAdminClient()

  // Recipes (incl. archived — the list toggles), their parts, the ingredient
  // list (for the picker), and a flat list of products.recipe_id to count how
  // many produced products use each recipe (the "in use" lock).
  const [recipesRes, partsRes, ingredientsRes, productsRes] = await Promise.all([
    (supabase as any).from('recipes').select('id, code, name, default_price, wholesale_price, archived_at').order('code'),
    (supabase as any).from('recipe_parts').select('recipe_id, ingredient_id, grams'),
    (supabase as any).from('ingredients').select('id, name').order('name'),
    (supabase as any).from('products').select('recipe_id'),
  ])

  const partsByRecipe = new Map<string, { ingredient_id: string; grams: number }[]>()
  for (const p of (partsRes.data ?? []) as Array<{ recipe_id: string; ingredient_id: string; grams: number }>) {
    const list = partsByRecipe.get(p.recipe_id) ?? []
    list.push({ ingredient_id: p.ingredient_id, grams: p.grams })
    partsByRecipe.set(p.recipe_id, list)
  }
  const inUseByRecipe = new Map<string, number>()
  for (const p of (productsRes.data ?? []) as Array<{ recipe_id: string | null }>) {
    if (!p.recipe_id) continue
    inUseByRecipe.set(p.recipe_id, (inUseByRecipe.get(p.recipe_id) ?? 0) + 1)
  }

  const recipes: RecipeRow[] = ((recipesRes.data ?? []) as Array<{
    id: string; code: number; name: string
    default_price: number | null; wholesale_price: number | null
    archived_at: string | null
  }>).map(r => ({
    ...r,
    parts:      partsByRecipe.get(r.id) ?? [],
    inUseCount: inUseByRecipe.get(r.id) ?? 0,
  }))

  const ingredients: IngredientRow[] = (ingredientsRes.data ?? []) as IngredientRow[]

  return (
    <div className="max-w-2xl mx-auto px-4 pt-6 pb-8">
      <Link href="/settings" className="inline-flex items-center gap-1 text-stone-500 text-sm mb-3">
        <ChevronLeft size={16} /> Settings
      </Link>
      <h1 className="text-xl font-semibold mb-1">Recipes</h1>
      <p className="text-stone-500 text-sm mb-4">
        Each recipe carries a stable <strong>#code</strong>, its ingredient parts, and retail/wholesale
        prices. A produced product points at a recipe for its cost basis; the parts lock once a product uses it.
      </p>
      <RecipeList recipes={recipes} ingredients={ingredients} />
    </div>
  )
}

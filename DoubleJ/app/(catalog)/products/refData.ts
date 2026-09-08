import { createAdminClient } from '@/lib/supabase-admin'
import { listRecipes, listFlourCompositions, listMenuSections } from '@/lib/queries/reference'

export type Ref = { id: string; name: string }

/**
 * Reference sets the ProductForm needs: recipes + flour compositions (produced
 * cost basis), ingredients + sub-products (assembled BOM rows). `excludeProductId`
 * drops the product being edited from the sub-product picker so it can't list
 * itself as a component (the DB `bom_no_self` check enforces it too).
 */
export async function loadProductRefData(excludeProductId?: string) {
  const supabase = createAdminClient()

  const [recipes, flourCompositions, menuSections, ingredientsRes, productsRes] = await Promise.all([
    listRecipes(supabase),
    listFlourCompositions(supabase),
    listMenuSections(supabase),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (supabase as any).from('ingredients').select('id, name').order('name'),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (supabase as any).from('products').select('id, name').is('archived_at', null).order('name'),
  ])

  const ingredients = (ingredientsRes.data ?? []) as Ref[]
  const products = ((productsRes.data ?? []) as Ref[]).filter(p => p.id !== excludeProductId)

  return {
    recipes: recipes.map(r => ({ id: r.id, name: r.name })),
    flourCompositions,
    menuSections: menuSections.map(s => ({ id: s.id, name: s.name })),
    ingredients,
    products,
  }
}

import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, OverheadRole, CustomerKind } from '@/lib/types'

/**
 * Reference-data queries: tables that change rarely (customers, recipes, flour
 * compositions, stores, additional costs, ingredient prices, parts). Pages and
 * forms pull from here so each only loads what it needs.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SB = SupabaseClient<Database> | any

export type RefRow         = { id: string; name: string }
export type CustomerRefRow = RefRow & { code: number; kind: CustomerKind; address: string | null }
export type RecipeRow      = { id: string; name: string; default_price: number | null; wholesale_price: number | null }
export type AdditionalCostRow = {
  id: string; label: string; amount_per_loaf: number
  displayed: boolean; role: OverheadRole
}
export type PriceRow      = { ingredient_id: string; price_per_gram: number }
export type RecipePartRow = { recipe_id: string; ingredient_id: string; grams: number }
export type FlourPartRow  = { flour_composition_id: string; ingredient_id: string; grams: number }

// Active customers only — archived rows (including those merged away) are
// filtered out so pickers can't surface them. Settings → Customers bypasses
// this helper and queries directly so it can toggle archived visibility.
export async function listCustomers(sb: SB): Promise<CustomerRefRow[]> {
  const { data } = await sb
    .from('customers')
    .select('id, code, name, kind, address')
    .is('archived_at', null)
    .order('name')
  return (data ?? []) as CustomerRefRow[]
}

// Active recipes / flour compositions only — feed the product-catalog pickers.
// Settings pages bypass these to show a "Show archived" toggle.
export async function listRecipes(sb: SB): Promise<RecipeRow[]> {
  const { data } = await sb
    .from('recipes')
    .select('id, name, default_price, wholesale_price')
    .is('archived_at', null)
    .order('name')
  return (data ?? []) as RecipeRow[]
}

export async function listFlourCompositions(sb: SB): Promise<RefRow[]> {
  const { data } = await sb
    .from('flour_compositions')
    .select('id, name')
    .is('archived_at', null)
    .order('name')
  return (data ?? []) as RefRow[]
}

/** Active stores only — feeds the receipt store picker. Settings → Stores
 *  queries directly so it can toggle archived visibility. */
export async function listStores(sb: SB): Promise<RefRow[]> {
  const { data } = await sb
    .from('stores')
    .select('id, name')
    .is('archived_at', null)
    .order('name')
  return (data ?? []) as RefRow[]
}

export type MenuSectionRow = RefRow & { sort_order: number }

/** Active menu sections in POS display order. Feeds the POS grouping + the
 *  product form's section dropdown. Settings bypasses this to show archived. */
export async function listMenuSections(sb: SB): Promise<MenuSectionRow[]> {
  const { data } = await sb
    .from('menu_sections')
    .select('id, name, sort_order')
    .is('archived_at', null)
    .order('sort_order')
    .order('name')
  return (data ?? []) as MenuSectionRow[]
}

export async function listAdditionalCosts(sb: SB): Promise<AdditionalCostRow[]> {
  const { data } = await sb
    .from('additional_costs')
    .select('id, label, amount_per_loaf, displayed, role')
    .order('label')
  return (data ?? []) as AdditionalCostRow[]
}

export async function listRecipeParts(sb: SB): Promise<RecipePartRow[]> {
  const { data } = await sb.from('recipe_parts').select('recipe_id, ingredient_id, grams')
  return (data ?? []) as RecipePartRow[]
}

export async function listFlourParts(sb: SB): Promise<FlourPartRow[]> {
  const { data } = await sb.from('flour_composition_parts').select('flour_composition_id, ingredient_id, grams')
  return (data ?? []) as FlourPartRow[]
}

export async function listIngredientPrices(sb: SB): Promise<PriceRow[]> {
  const { data } = await sb.from('ingredient_prices').select('ingredient_id, price_per_gram')
  return (data ?? []) as PriceRow[]
}

import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/types'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SB = SupabaseClient<Database> | any

export type IngredientRow = {
  id:                    string
  name:                  string
  low_stock_threshold_g: number | null
}

export async function listIngredients(sb: SB): Promise<IngredientRow[]> {
  const { data } = await sb
    .from('ingredients')
    .select('id, name, low_stock_threshold_g')
    .order('name')
  return (data ?? []) as IngredientRow[]
}

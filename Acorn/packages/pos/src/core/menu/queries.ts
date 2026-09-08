import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '../types/index'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SB = SupabaseClient<Database> | any

export type RefRow         = { id: string; name: string }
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

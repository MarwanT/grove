import Link from 'next/link'
import { ChevronLeft } from 'lucide-react'
import { createAdminClient } from '@/lib/supabase-admin'
import MenuSectionList, { type MenuSectionRow } from './MenuSectionList'
import { requireOwner } from '@/lib/auth/guard'

/* eslint-disable @typescript-eslint/no-explicit-any */

export default async function MenuSectionsSettingsPage() {
  await requireOwner()
  const supabase = createAdminClient()
  // Query directly (not listMenuSections) so archived rows are included — the list
  // toggles their visibility client-side.
  const { data } = await (supabase as any)
    .from('menu_sections')
    .select('id, code, name, sort_order, archived_at')
    .order('sort_order').order('name')

  const sections: MenuSectionRow[] = (data ?? []) as MenuSectionRow[]

  return (
    <div className="max-w-lg mx-auto px-4 pt-6 pb-8">
      <Link href="/settings" className="inline-flex items-center gap-1 text-stone-500 text-sm mb-3">
        <ChevronLeft size={16} /> Settings
      </Link>
      <h1 className="text-xl font-semibold mb-1">Menu sections</h1>
      <p className="text-stone-500 text-sm mb-4">
        How the POS groups items. Lower <strong>order</strong> shows first. Rename freely;
        archive the ones you no longer use — products keep their reference and fall to
        &ldquo;Other&rdquo; until reassigned.
      </p>
      <MenuSectionList sections={sections} />
    </div>
  )
}

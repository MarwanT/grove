import { requireOwner } from '@/lib/auth/guard'
import Link from 'next/link'
import { ChevronLeft } from 'lucide-react'
import { createAdminClient } from '@/lib/supabase-admin'
import FlourCompositionList, {
  type FlourCompositionRow, type IngredientRow,
} from './FlourCompositionList'

/* eslint-disable @typescript-eslint/no-explicit-any */

export default async function FlourCompositionsSettingsPage() {
  await requireOwner()
  const supabase = createAdminClient()

  const [fcRes, partsRes, ingredientsRes, productsRes] = await Promise.all([
    (supabase as any)
      .from('flour_compositions')
      .select('id, code, name, archived_at')
      .order('code'),
    (supabase as any).from('flour_composition_parts').select('flour_composition_id, ingredient_id, grams'),
    (supabase as any).from('ingredients').select('id, name').order('name'),
    (supabase as any).from('products').select('flour_composition_id'),
  ])

  const partsByFc = new Map<string, { ingredient_id: string; grams: number }[]>()
  for (const p of (partsRes.data ?? []) as Array<{ flour_composition_id: string; ingredient_id: string; grams: number }>) {
    const list = partsByFc.get(p.flour_composition_id) ?? []
    list.push({ ingredient_id: p.ingredient_id, grams: p.grams })
    partsByFc.set(p.flour_composition_id, list)
  }
  const inUseByFc = new Map<string, number>()
  for (const p of (productsRes.data ?? []) as Array<{ flour_composition_id: string | null }>) {
    if (!p.flour_composition_id) continue
    inUseByFc.set(p.flour_composition_id, (inUseByFc.get(p.flour_composition_id) ?? 0) + 1)
  }

  const compositions: FlourCompositionRow[] = ((fcRes.data ?? []) as Array<{
    id: string; code: number; name: string; archived_at: string | null
  }>).map(c => ({
    ...c,
    parts:      partsByFc.get(c.id) ?? [],
    inUseCount: inUseByFc.get(c.id) ?? 0,
  }))

  const ingredients: IngredientRow[] = (ingredientsRes.data ?? []) as IngredientRow[]

  return (
    <div className="max-w-2xl mx-auto px-4 pt-6 pb-8">
      <Link href="/settings" className="inline-flex items-center gap-1 text-stone-500 text-sm mb-3">
        <ChevronLeft size={16} /> Settings
      </Link>
      <h1 className="text-xl font-semibold mb-1">Flour compositions</h1>
      <p className="text-stone-500 text-sm mb-4">
        Each composition carries a stable <strong>#code</strong> — a flour mix a produced
        product can use as its dough. Once a product uses it, its
        <strong> parts list locks</strong> — name stays editable, archive replaces delete.
      </p>
      <FlourCompositionList compositions={compositions} ingredients={ingredients} />
    </div>
  )
}

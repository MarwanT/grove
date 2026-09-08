import Link from 'next/link'
import { ChevronLeft } from 'lucide-react'
import { createAdminClient } from '@/lib/supabase-admin'
import { listIngredients } from '@/lib/queries/overview'
import { getCurrentStock } from '@/lib/queries/receipts'
import IngredientsList from './IngredientsList'
import { requireOwner } from '@/lib/auth/guard'

export default async function IngredientsSettingsPage() {
  await requireOwner()
  const supabase = createAdminClient()
  const [ingredients, stock] = await Promise.all([
    listIngredients(supabase),
    getCurrentStock(supabase),
  ])

  return (
    <div className="max-w-lg mx-auto px-4 pt-6 pb-8">
      <Link href="/settings" className="inline-flex items-center gap-1 text-stone-500 text-sm mb-3">
        <ChevronLeft size={16} /> Settings
      </Link>
      <h1 className="text-xl font-semibold mb-1">Ingredients</h1>
      <p className="text-stone-500 text-sm mb-4">
        Add, rename, and set a low-stock threshold per ingredient. When
        on-hand grams drop below the threshold, the ingredient appears
        in /overview&apos;s Low stock section and on /receipts.
      </p>
      <IngredientsList ingredients={ingredients} stock={stock} />
    </div>
  )
}

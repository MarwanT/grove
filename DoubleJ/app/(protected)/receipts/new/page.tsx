import Link from 'next/link'
import { ChevronLeft } from 'lucide-react'
import { createAdminClient } from '@/lib/supabase-admin'
import { listIngredients } from '@/lib/queries/overview'
import { listStores } from '@/lib/queries/reference'
import ReceiptForm from '../ReceiptForm'
import { requireOwner } from '@/lib/auth/guard'

export default async function NewReceiptPage() {
  await requireOwner()
  const supabase = createAdminClient()
  const [ingredients, stores] = await Promise.all([
    listIngredients(supabase),
    listStores(supabase),
  ])

  return (
    <div className="max-w-lg mx-auto px-4 pt-6 pb-8">
      <Link href="/receipts" className="inline-flex items-center gap-1 text-stone-500 text-sm mb-3">
        <ChevronLeft size={16} /> Receipts
      </Link>
      <h1 className="text-xl font-semibold mb-1">New receipt</h1>
      <p className="text-stone-500 text-sm mb-4">
        One store bill. Add each item you bought — saving it updates ingredient stock.
      </p>
      <ReceiptForm stores={stores} ingredients={ingredients} />
    </div>
  )
}

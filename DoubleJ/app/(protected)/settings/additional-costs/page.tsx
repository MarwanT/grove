import Link from 'next/link'
import { ChevronLeft } from 'lucide-react'
import { createAdminClient } from '@/lib/supabase-admin'
import { listAdditionalCosts } from '@/lib/queries/reference'
import AdditionalCostsList from './AdditionalCostsList'
import { requireOwner } from '@/lib/auth/guard'

export default async function AdditionalCostsSettingsPage() {
  await requireOwner()
  const supabase = createAdminClient()
  const rows = await listAdditionalCosts(supabase)

  return (
    <div className="max-w-lg mx-auto px-4 pt-6 pb-8">
      <Link href="/settings" className="inline-flex items-center gap-1 text-stone-500 text-sm mb-3">
        <ChevronLeft size={16} /> Settings
      </Link>
      <h1 className="text-xl font-semibold mb-1">Additional costs</h1>
      <p className="text-stone-500 text-sm mb-4">
        Overhead applied per produced unit — the <strong>overhead</strong> rows (Gas etc.)
        feed each produced product&apos;s cost estimate. The legacy kneader / baker labor rows
        are no longer used.
      </p>
      <AdditionalCostsList rows={rows} />
    </div>
  )
}

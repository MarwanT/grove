import Link from 'next/link'
import { ChevronLeft } from 'lucide-react'
import { createAdminClient } from '@/lib/supabase-admin'
import StoreList, { type StoreRow } from './StoreList'
import { requireOwner } from '@/lib/auth/guard'

/* eslint-disable @typescript-eslint/no-explicit-any */

export default async function StoresSettingsPage() {
  await requireOwner()
  const supabase = createAdminClient()
  // Query directly (not listStores) so archived rows are included — the list
  // toggles their visibility client-side.
  const { data } = await (supabase as any)
    .from('stores')
    .select('id, code, name, archived_at')
    .order('code')

  const stores: StoreRow[] = (data ?? []) as StoreRow[]

  return (
    <div className="max-w-lg mx-auto px-4 pt-6 pb-8">
      <Link href="/settings" className="inline-flex items-center gap-1 text-stone-500 text-sm mb-3">
        <ChevronLeft size={16} /> Settings
      </Link>
      <h1 className="text-xl font-semibold mb-1">Stores</h1>
      <p className="text-stone-500 text-sm mb-4">
        Where you buy supplies. Each store carries a stable <strong>#code</strong>;
        pick one per receipt. Archive the ones you no longer use — history keeps
        its references.
      </p>
      <StoreList stores={stores} />
    </div>
  )
}

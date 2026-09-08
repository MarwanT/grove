import Link from 'next/link'
import { ChevronLeft } from 'lucide-react'
import { createAdminClient } from '@/lib/supabase-admin'
import { listCustomersWithSubCounts } from '@/lib/queries/customers'
import CustomerList from './CustomerList'
import { requireOwner } from '@/lib/auth/guard'

export type { CustomerListRow as CustomerRow } from '@/lib/queries/customers'

export default async function CustomersSettingsPage() {
  await requireOwner()
  const supabase = createAdminClient()
  const customers = await listCustomersWithSubCounts(supabase)

  return (
    <div className="max-w-lg mx-auto px-4 pt-6 pb-8">
      <Link href="/settings" className="inline-flex items-center gap-1 text-stone-500 text-sm mb-3">
        <ChevronLeft size={16} /> Settings
      </Link>
      <h1 className="text-xl font-semibold mb-1">Customers</h1>
      <p className="text-stone-500 text-sm mb-4">
        Tap a customer to manage their weekly subscription lines.
      </p>
      <CustomerList customers={customers} />
    </div>
  )
}

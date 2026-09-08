import Link from 'next/link'
import { ChevronLeft } from 'lucide-react'
import { createAdminClient } from '@/lib/supabase-admin'
import { listCustomers } from '@/lib/queries/reference'
import NewDemandForm from './NewDemandForm'

export default async function NewDemandPage() {
  const supabase = createAdminClient()
  const [customers, productsRes] = await Promise.all([
    listCustomers(supabase),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (supabase as any).from('products').select('id, name, retail_price').is('archived_at', null).order('name'),
  ])
  const products = (productsRes.data ?? []) as { id: string; name: string; retail_price: number | null }[]

  return (
    <div className="max-w-2xl mx-auto px-4 pt-6 pb-8">
      <Link href="/demand" className="inline-flex items-center gap-1 text-stone-500 text-sm mb-3">
        <ChevronLeft size={16} /> Orders
      </Link>
      <h1 className="text-xl font-semibold mb-4">New order</h1>
      <NewDemandForm customers={customers} products={products} />
    </div>
  )
}

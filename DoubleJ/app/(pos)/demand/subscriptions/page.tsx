import Link from 'next/link'
import { ChevronLeft } from 'lucide-react'
import { createAdminClient } from '@/lib/supabase-admin'
import PullSubsClient, { type SubLine } from './PullSubsClient'

/* eslint-disable @typescript-eslint/no-explicit-any */

export default async function PullSubsPage() {
  const supabase = createAdminClient()
  const { data } = await (supabase as any)
    .from('customer_subscriptions')
    .select('id, customer_id, default_quantity, default_product_id, customer:customers(id, name), default_product:products(id, name, retail_price)')
    .eq('active', true)
    .order('customer_id')

  const subs: SubLine[] = ((data ?? []) as any[]).map(s => ({
    id:           s.id,
    customerId:   s.customer_id,
    customerName: s.customer?.name ?? 'Unknown',
    productId:    s.default_product?.id ?? null,
    productName:  s.default_product?.name ?? null,
    retailPrice:  s.default_product?.retail_price ?? null,
    qty:          Number(s.default_quantity),
  }))

  return (
    <div className="max-w-2xl mx-auto px-4 pt-6 pb-8">
      <Link href="/demand" className="inline-flex items-center gap-1 text-stone-500 text-sm mb-3">
        <ChevronLeft size={16} /> Orders
      </Link>
      <h1 className="text-xl font-semibold mb-1">Pull subscriptions</h1>
      <p className="text-stone-500 text-sm mb-4">
        Turn active subscriptions into demand orders — one order per customer. Lines without a
        mapped product are skipped; set a product on each subscription in Settings → Customers.
      </p>
      <PullSubsClient subs={subs} />
    </div>
  )
}

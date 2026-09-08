import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ChevronLeft } from 'lucide-react'
import { createAdminClient } from '@/lib/supabase-admin'
import { getDemandOrder } from '@/lib/domain/orders/service'
import DemandDetailClient, { type DemandDetail } from './DemandDetailClient'

type Ctx = { params: Promise<{ id: string }> }

/* eslint-disable @typescript-eslint/no-explicit-any */

export default async function DemandDetailPage({ params }: Ctx) {
  const { id } = await params
  const supabase = createAdminClient()

  const [raw, productsRes] = await Promise.all([
    getDemandOrder(supabase, id) as Promise<any>,
    (supabase as any).from('products').select('id, name, retail_price').is('archived_at', null).order('name'),
  ])
  if (!raw) notFound()

  const order: DemandDetail = {
    id:          raw.id,
    orderNumber: raw.order_number,
    customerName: raw.customer?.name ?? 'Unknown',
    neededBy:    raw.needed_by,
    deliveryAddress: raw.delivery_address ?? raw.customer?.address ?? null,
    addressIsDefault: !raw.delivery_address && !!raw.customer?.address,
    note:        raw.note,
    deliveredAt: raw.delivered_at,
    cancelledAt: raw.cancelled_at,
    items: (raw.order_items ?? []).map((i: any) => ({
      id:          i.id,
      productId:   i.product_id,
      productName: i.product?.name ?? '—',
      qty:         Number(i.qty),
      unitPrice:   i.unit_price_usd != null ? Number(i.unit_price_usd) : null,
      fulfilledQty: Number(i.fulfilled_qty),
      missingQty:   Number(i.missing_qty ?? 0),
    })),
  }
  const products = (productsRes.data ?? []) as { id: string; name: string; retail_price: number | null }[]

  return (
    <div className="max-w-2xl mx-auto px-4 pt-6 pb-8">
      <Link href="/demand" className="inline-flex items-center gap-1 text-stone-500 text-sm mb-3">
        <ChevronLeft size={16} /> Orders
      </Link>
      <h1 className="text-xl font-semibold mb-4">{order.customerName} <span className="text-stone-400 font-normal">#{order.orderNumber}</span></h1>
      <DemandDetailClient order={order} products={products} />
    </div>
  )
}

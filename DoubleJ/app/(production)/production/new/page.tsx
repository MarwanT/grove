import Link from 'next/link'
import { ChevronLeft } from 'lucide-react'
import { createAdminClient } from '@/lib/supabase-admin'
import { reconcileDemand } from '@/lib/domain/production/reconcile'
import { openOrderLinesByProduct } from '@/lib/domain/orders/service'
import PlanBakeForm from './PlanBakeForm'
import type { PlanDemandProduct } from './planLines'

type Search = { searchParams: Promise<{ prefill?: string }> }

/** Parse `?prefill=<productId>:<qty>,<productId>:<qty>` from the reconciliation board. */
function parsePrefill(raw: string | undefined): { productId: string; qty: number }[] {
  if (!raw) return []
  return raw.split(',').map(pair => {
    const [productId, qty] = pair.split(':')
    return { productId, qty: Number(qty) }
  }).filter(p => p.productId && p.qty > 0)
}

export default async function NewBakePage({ searchParams }: Search) {
  const supabase = createAdminClient()
  // Only produced products can be baked into stock.
  const [productsRes, recon, openLines] = await Promise.all([
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (supabase as any).from('products').select('id, name').eq('cost_class', 'produced').is('archived_at', null).order('name'),
    reconcileDemand(supabase),
    openOrderLinesByProduct(supabase),
  ])
  const products = (productsRes.data ?? []) as { id: string; name: string }[]

  // "What's needed" panel: each produced product with open demand + the orders behind it.
  const demand: PlanDemandProduct[] = recon.map(l => ({
    productId: l.productId, name: l.name,
    toBake: l.toBake, onHand: l.onHand, reserved: l.reserved, free: l.free,
    orders: (openLines.get(l.productId) ?? []).map(o => ({
      orderId: o.orderId, orderNumber: o.orderNumber, customerName: o.customerName, neededBy: o.neededBy, open: o.open,
    })),
  }))

  const { prefill } = await searchParams
  const nameById = new Map(products.map(p => [p.id, p.name]))
  const initialLines = parsePrefill(prefill)
    .filter(p => nameById.has(p.productId))
    .map(p => ({ productId: p.productId, productName: nameById.get(p.productId)!, qty: p.qty }))

  return (
    <div className="max-w-2xl mx-auto px-4 pt-6 pb-8">
      <Link href="/production" className="inline-flex items-center gap-1 text-stone-500 text-sm mb-3">
        <ChevronLeft size={16} /> Production
      </Link>
      <h1 className="text-xl font-semibold mb-4">Plan a bake</h1>
      {initialLines.length > 0 && (
        <p className="text-sm text-stone-500 mb-3">Prefilled from open orders — adjust as needed.</p>
      )}
      <PlanBakeForm products={products} initialLines={initialLines} demand={demand} />
    </div>
  )
}

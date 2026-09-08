import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ChevronLeft } from 'lucide-react'
import { createAdminClient } from '@/lib/supabase-admin'
import { getBakePlan } from '@/lib/domain/production/service'
import { loadCostContext, productUnitCost } from '@/lib/domain/products/cost'
import BakeDetailClient, { type BakeDetail } from './BakeDetailClient'
import { currentRole } from '@/lib/auth/guard'

type Ctx = { params: Promise<{ id: string }> }

/* eslint-disable @typescript-eslint/no-explicit-any */

export default async function BakeDetailPage({ params }: Ctx) {
  const { id } = await params
  const supabase = createAdminClient()

  const [raw, productsRes, costCtx, role] = await Promise.all([
    getBakePlan(supabase, id) as Promise<any>,
    (supabase as any).from('products').select('id, name').eq('cost_class', 'produced').is('archived_at', null).order('name'),
    loadCostContext(supabase),
    currentRole(),
  ])
  if (!raw) notFound()

  // A cashier can see the bake (they work the counter during one) but not its cost.
  const showCost = role === 'owner'

  const bake: BakeDetail = {
    id:         raw.id,
    bakeNumber: raw.bake_number,
    status:     raw.status,
    bakeAt:     raw.planned_bake_at,
    prepAt:     raw.planned_prep_at,
    kneadAt:    raw.planned_knead_at,
    deliveryAt: raw.planned_delivery_at,
    note:       raw.note,
    items: (raw.bake_items ?? []).map((i: any) => ({
      id:          i.id,
      productId:   i.product_id,
      productName: i.product?.name ?? '—',
      plannedQty:  Number(i.planned_qty),
      producedQty: Number(i.produced_qty),
      // Cost is owner-only; a cashier gets nulls/zero rather than a filtered UI, so
      // there is no partially-populated cost view to misread.
      unitCost:    showCost && i.unit_cost_usd != null ? Number(i.unit_cost_usd) : null,
      // Live estimate so the bake shows expected cost before anything is produced.
      plannedUnitCost: showCost ? productUnitCost(i.product_id, costCtx) : 0,
    })),
  }
  const products = (productsRes.data ?? []) as { id: string; name: string }[]

  return (
    <div className="max-w-2xl mx-auto px-4 pt-6 pb-8">
      <Link href="/production" className="inline-flex items-center gap-1 text-stone-500 text-sm mb-3">
        <ChevronLeft size={16} /> Production
      </Link>
      <h1 className="text-xl font-semibold mb-4">Bake #{bake.bakeNumber}</h1>
      <BakeDetailClient bake={bake} showCost={showCost} products={products} />
    </div>
  )
}

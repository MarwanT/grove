import Link from 'next/link'
import { Croissant } from 'lucide-react'
import { createAdminClient } from '@/lib/supabase-admin'
import { listStock } from '@/lib/domain/inventory/movements'
import { demandByProduct } from '@/lib/domain/orders/service'
import type { ProductCostClass } from '@/lib/types'
import StockClient, { type StockRow } from './StockClient'

export default async function StockPage() {
  const supabase = createAdminClient()
  const [rows, reserved] = await Promise.all([
    listStock(supabase) as Promise<Array<{
      product_id: string; name: string; cost_class: ProductCostClass; on_hand: number
    }>>,
    demandByProduct(supabase),   // productId → Σ open order lines (the soft reservation)
  ])

  const stock: StockRow[] = rows.map(r => {
    const onHand = Number(r.on_hand)
    const res    = reserved.get(r.product_id) ?? 0
    return {
      productId: r.product_id,
      name:      r.name,
      costClass: r.cost_class,
      onHand,
      reserved:  res,
      free:      onHand - res,
    }
  })

  return (
    <div className="max-w-2xl mx-auto px-4 pt-6 pb-8">
      <div className="flex items-center justify-between mb-1">
        <h1 className="text-xl font-semibold">Finished-goods stock</h1>
        <Link href="/products" className="inline-flex items-center gap-1 text-stone-500 text-sm px-2 py-1.5">
          <Croissant size={16} /> Catalog
        </Link>
      </div>
      <p className="text-stone-500 text-sm mb-4">
        On-hand is <strong>derived</strong> from an append-only movement log — production adds,
        sales subtract. Here you can record a manual count correction.
      </p>
      <StockClient stock={stock} />
    </div>
  )
}

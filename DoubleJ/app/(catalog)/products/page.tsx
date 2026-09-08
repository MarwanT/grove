import Link from 'next/link'
import { Plus, Boxes } from 'lucide-react'
import { createAdminClient } from '@/lib/supabase-admin'
import { listProducts } from '@/lib/domain/products/service'
import { loadCostContext, productUnitCost } from '@/lib/domain/products/cost'
import { formatUSD } from '@/lib/utils'
import type { ProductCostClass } from '@/lib/types'
import { requireOwner } from '@/lib/auth/guard'

const CLASS_BADGE: Record<ProductCostClass, { label: string; cls: string }> = {
  produced:  { label: 'Produced',  cls: 'bg-amber-50 text-amber-800' },
  assembled: { label: 'Assembled', cls: 'bg-sky-50 text-sky-800' },
  resale:    { label: 'Resale',    cls: 'bg-violet-50 text-violet-800' },
}

type Row = {
  id: string; code: number; name: string
  cost_class: ProductCostClass
  section: { name: string } | null
  menu_visible: boolean
  retail_price: number | null
  archived_at: string | null
}

export default async function ProductsPage() {
  await requireOwner()
  const supabase = createAdminClient()
  const [products, costCtx] = await Promise.all([
    listProducts(supabase) as Promise<Row[]>,
    loadCostContext(supabase),
  ])

  return (
    <div className="max-w-2xl mx-auto px-4 pt-6 pb-8">
      <div className="flex items-center justify-between mb-1">
        <h1 className="text-xl font-semibold">Menu &amp; catalog</h1>
        <div className="flex items-center gap-2">
          <Link href="/stock" className="inline-flex items-center gap-1 text-stone-500 text-sm px-2 py-1.5">
            <Boxes size={16} /> Stock
          </Link>
          <Link
            href="/products/new"
            className="inline-flex items-center gap-1 rounded-lg bg-amber-800 px-3 py-1.5 text-sm font-medium text-white"
          >
            <Plus size={16} /> New
          </Link>
        </div>
      </div>
      <p className="text-stone-500 text-sm mb-4">
        Everything the bakery sells — <strong>produced</strong> (baked from a recipe),
        <strong> assembled</strong> (a bill of materials), or <strong>resale</strong> (bought &amp; resold).
        Each carries a stable <strong>#code</strong>.
      </p>

      {products.length === 0 ? (
        <p className="text-stone-400 text-sm">No products yet. Tap <strong>New</strong> to add one.</p>
      ) : (
        <ul className="space-y-2">
          {products.map(p => {
            const badge = CLASS_BADGE[p.cost_class]
            const cost = productUnitCost(p.id, costCtx)
            return (
              <li key={p.id}>
                <Link
                  href={`/products/${p.id}`}
                  className={`flex items-center gap-3 bg-white rounded-2xl border border-stone-100 shadow-sm px-4 py-3 active:bg-stone-50 ${p.archived_at ? 'opacity-60' : ''}`}
                >
                  <span className="text-stone-300 text-xs tabular-nums w-8 shrink-0">#{p.code}</span>
                  <div className="flex-1 min-w-0">
                    <p className="font-medium text-stone-800 truncate">
                      {p.name}
                      {p.archived_at && <span className="ml-2 text-xs text-stone-400">(archived)</span>}
                      {!p.menu_visible && <span className="ml-2 text-xs text-stone-400">· hidden from POS</span>}
                    </p>
                    {p.section && <p className="text-stone-500 text-xs truncate">{p.section.name}</p>}
                  </div>
                  <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${badge.cls}`}>{badge.label}</span>
                  <span className="shrink-0 w-20 text-right leading-tight">
                    <span className="block text-sm text-stone-700 tabular-nums">
                      {p.retail_price != null ? `$${p.retail_price.toFixed(2)}` : '—'}
                    </span>
                    {cost > 0 && (
                      <span className="block text-xs text-stone-400 tabular-nums">cost {formatUSD(cost)}</span>
                    )}
                  </span>
                </Link>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

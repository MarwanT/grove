import Link from 'next/link'
import { ChevronLeft, Plus } from 'lucide-react'
import { createAdminClient, requireOwner } from '../server'
import { listProducts } from '../core/products'
import { formatUSD } from '../core/money'

type Row = {
  id: string; code: number; name: string
  section: { name: string } | null
  menu_visible: boolean
  retail_price: number | null
  unit_cost_usd: number | null
  archived_at: string | null
}

/** The catalog as the POS sees it: every product with its section, price and flat unit cost. */
export default async function ProductsPage() {
  await requireOwner()
  const supabase = createAdminClient()
  const products = (await listProducts(supabase)) as Row[]

  return (
    <div className="max-w-2xl mx-auto px-4 pt-6 pb-8">
      <Link href="/settings" className="inline-flex items-center gap-1 text-stone-500 text-sm mb-3">
        <ChevronLeft size={16} /> Settings
      </Link>
      <div className="flex items-center justify-between mb-1">
        <h1 className="text-xl font-semibold">Products</h1>
        <Link
          href="/products/new"
          className="inline-flex items-center gap-1 rounded-lg bg-amber-800 px-3 py-1.5 text-sm font-medium text-white"
        >
          <Plus size={16} /> New
        </Link>
      </div>
      <p className="text-stone-500 text-sm mb-4">
        Everything the POS sells. Each carries a stable <strong>#code</strong>; the unit cost
        is optional and only feeds the stats.
      </p>

      {products.length === 0 ? (
        <p className="text-stone-400 text-sm">No products yet. Tap <strong>New</strong> to add one.</p>
      ) : (
        <ul className="space-y-2">
          {products.map(p => (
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
                <span className="shrink-0 w-20 text-right leading-tight">
                  <span className="block text-sm text-stone-700 tabular-nums">
                    {p.retail_price != null ? formatUSD(p.retail_price) : '—'}
                  </span>
                  {p.unit_cost_usd != null && p.unit_cost_usd > 0 && (
                    <span className="block text-xs text-stone-400 tabular-nums">cost {formatUSD(p.unit_cost_usd)}</span>
                  )}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

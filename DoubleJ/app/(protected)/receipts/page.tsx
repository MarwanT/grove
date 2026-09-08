import Link from 'next/link'
import { Plus, AlertTriangle, ChevronRight } from 'lucide-react'
import { createAdminClient } from '@/lib/supabase-admin'
import { formatUSDFine, formatDate, formatGrams } from '@/lib/utils'
import { listReceipts, getCurrentStock, DEFAULT_RECEIPT_LIST_LIMIT } from '@/lib/queries/receipts'
import { listIngredients } from '@/lib/queries/overview'
import { requireOwner } from '@/lib/auth/guard'

export default async function ReceiptsPage() {
  await requireOwner()
  const supabase = createAdminClient()
  const [receipts, stock, ingredients] = await Promise.all([
    listReceipts(supabase),
    getCurrentStock(supabase),
    listIngredients(supabase),
  ])

  const lowStock = ingredients
    .filter(i => i.low_stock_threshold_g != null)
    .map(i => ({
      id:        i.id,
      name:      i.name,
      threshold: i.low_stock_threshold_g!,
      on_hand:   stock.get(i.id) ?? 0,
    }))
    .filter(x => x.on_hand < x.threshold)
    .sort((a, b) => (b.threshold - b.on_hand) - (a.threshold - a.on_hand))

  return (
    <div className="max-w-3xl mx-auto px-4 pt-6 pb-8">
      <div className="flex items-center justify-between mb-5">
        <h1 className="text-xl font-semibold">Receipts</h1>
        <Link
          href="/receipts/new"
          className="w-10 h-10 rounded-full bg-amber-800 text-white flex items-center justify-center"
          aria-label="New receipt"
        >
          <Plus size={22} />
        </Link>
      </div>

      {/* Low-stock banner */}
      {lowStock.length > 0 && (
        <div className="mb-4 rounded-2xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm">
          <div className="flex items-center gap-1.5 font-semibold text-amber-900 mb-1">
            <AlertTriangle size={14} />
            Low stock
          </div>
          <ul className="space-y-0.5 text-xs text-amber-900">
            {lowStock.map(x => (
              <li key={x.id} className="flex items-center justify-between tabular-nums">
                <span className="font-medium">{x.name}</span>
                <span>{formatGrams(x.on_hand)} / {formatGrams(x.threshold)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {receipts.length === 0 ? (
        <p className="text-center text-stone-400 py-16">
          No receipts yet. Tap + to record a store bill.
        </p>
      ) : (
        <ul className="space-y-3">
          {receipts.map(r => {
            const total           = r.items.reduce((s, it) => s + it.total_price_usd, 0)
            const itemCount       = r.items.length
            const ingredientLines = r.items.filter(it => it.kind === 'ingredient')
            const inStock         = ingredientLines.filter(it => it.remaining > 0).length
            const meta = [`${itemCount} item${itemCount === 1 ? '' : 's'}`]
            if (ingredientLines.length > 0) meta.push(`${inStock} in stock`)
            meta.push(formatDate(r.purchased_at))
            return (
              <li key={r.id}>
                <Link
                  href={`/receipts/${r.id}`}
                  className="flex items-center gap-3 bg-white rounded-2xl border border-stone-100 shadow-sm px-4 py-3 active:bg-stone-50"
                >
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-stone-800 truncate">{r.store?.name ?? '—'}</span>
                      <span className="text-xs text-stone-400 tabular-nums shrink-0">#{r.receipt_no}</span>
                    </div>
                    <p className="text-stone-400 text-xs mt-0.5">
                      {meta.join(' · ')}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="font-semibold text-stone-800 tabular-nums">{formatUSDFine(total)}</p>
                    {r.currency === 'lbp' && <p className="text-stone-400 text-xs">paid in LBP</p>}
                  </div>
                  <ChevronRight size={18} className="text-stone-300 shrink-0" />
                </Link>
              </li>
            )
          })}
        </ul>
      )}

      {receipts.length >= DEFAULT_RECEIPT_LIST_LIMIT && (
        <p className="text-stone-400 text-xs text-center mt-3">
          Showing the {DEFAULT_RECEIPT_LIST_LIMIT} most recent — older receipts hidden.
        </p>
      )}
    </div>
  )
}

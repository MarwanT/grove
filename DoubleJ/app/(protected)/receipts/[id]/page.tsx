import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ChevronLeft } from 'lucide-react'
import { createAdminClient } from '@/lib/supabase-admin'
import { formatUSDFine, formatDate, formatGrams } from '@/lib/utils'
import { getReceipt, type ReceiptItemRow } from '@/lib/queries/receipts'
import ReceiptItemActions from '../ReceiptItemActions'
import DeleteReceiptButton from '../DeleteReceiptButton'
import { requireOwner } from '@/lib/auth/guard'

type Params = { params: Promise<{ id: string }> }

function pricePerGram(it: ReceiptItemRow): number {
  if (!it.weight_g) return 0
  return it.total_price_usd / (it.weight_g * it.quantity)
}

export default async function ReceiptDetailPage({ params }: Params) {
  await requireOwner()
  const { id } = await params
  const supabase = createAdminClient()
  const receipt = await getReceipt(supabase, id)
  if (!receipt) notFound()

  const total = receipt.items.reduce((s, it) => s + it.total_price_usd, 0)

  return (
    <div className="max-w-2xl mx-auto px-4 pt-6 pb-8">
      <Link href="/receipts" className="inline-flex items-center gap-1 text-stone-500 text-sm mb-3">
        <ChevronLeft size={16} /> Receipts
      </Link>

      {/* Header */}
      <div className="bg-white rounded-2xl border border-stone-100 shadow-sm p-4 mb-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-semibold truncate">{receipt.store?.name ?? '—'}</h1>
              <span className="text-xs text-stone-400 tabular-nums">#{receipt.receipt_no}</span>
            </div>
            <p className="text-stone-500 text-sm mt-0.5">{formatDate(receipt.purchased_at)}</p>
            {receipt.currency === 'lbp' && receipt.usd_lbp_rate != null && (
              <p className="text-stone-400 text-xs mt-0.5 tabular-nums">
                Paid in LBP @ {receipt.usd_lbp_rate.toLocaleString()} /USD
              </p>
            )}
            {receipt.note && <p className="text-stone-500 text-sm mt-1">{receipt.note}</p>}
          </div>
          <div className="text-right shrink-0">
            <p className="text-stone-400 text-xs">Total</p>
            <p className="text-lg font-semibold text-stone-800 tabular-nums">{formatUSDFine(total)}</p>
          </div>
        </div>
      </div>

      {/* Line items */}
      <ul className="space-y-3">
        {receipt.items.map(it => {
          const isIngredient = it.kind === 'ingredient'
          return (
            <li key={it.id} className="bg-white rounded-2xl border border-stone-100 shadow-sm px-4 py-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-semibold text-stone-800">
                      {isIngredient ? (it.ingredient?.name ?? '—') : (it.description ?? '—')}
                    </span>
                    {isIngredient ? (
                      <RemainingPill remaining={it.remaining} quantity={it.quantity} />
                    ) : (
                      <span className="text-xs px-2 py-0.5 rounded-full bg-stone-100 text-stone-500 font-medium">
                        Supply
                      </span>
                    )}
                  </div>
                  {isIngredient && it.brand && (
                    <p className="text-stone-500 text-sm mt-0.5 truncate">{it.brand}</p>
                  )}
                  <p className="text-stone-400 text-xs mt-0.5">
                    {isIngredient
                      ? <>{formatGrams(it.weight_g ?? 0)} × {it.quantity} · {formatUSDFine(pricePerGram(it))}/g</>
                      : <>Qty {it.quantity}</>}
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <p className="font-semibold text-stone-800 tabular-nums">{formatUSDFine(it.total_price_usd)}</p>
                  {it.line_price_lbp != null && (
                    <p className="text-stone-400 text-xs tabular-nums">{it.line_price_lbp.toLocaleString()} LBP</p>
                  )}
                </div>
              </div>
              <div className="flex justify-end pt-2">
                <ReceiptItemActions
                  receiptId={receipt.id}
                  itemId={it.id}
                  remaining={it.remaining}
                  showStockControls={isIngredient}
                />
              </div>
            </li>
          )
        })}
      </ul>

      <div className="mt-6 pt-4 border-t border-stone-100">
        <DeleteReceiptButton id={receipt.id} />
      </div>
    </div>
  )
}

function RemainingPill({ remaining, quantity }: { remaining: number; quantity: number }) {
  const out  = remaining === 0
  const low  = !out && remaining <= Math.ceil(quantity * 0.25)
  const tone =
    out ? 'bg-stone-100 text-stone-500' :
    low ? 'bg-amber-100 text-amber-800' :
          'bg-green-100 text-green-800'
  return (
    <span className={`text-xs px-2 py-0.5 rounded-full font-medium tabular-nums ${tone}`}>
      {remaining}/{quantity}
    </span>
  )
}

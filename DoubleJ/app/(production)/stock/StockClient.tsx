'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { api } from '@/lib/api/client'
import type { ProductCostClass } from '@/lib/types'

export type StockRow = {
  productId: string
  name: string
  costClass: ProductCostClass
  onHand: number
  reserved: number   // Σ open order lines claiming this product
  free: number       // onHand − reserved (may be NEGATIVE = reservations oversold)
}

const CLASS_BADGE: Record<ProductCostClass, { label: string; cls: string }> = {
  produced:  { label: 'Produced',  cls: 'bg-amber-50 text-amber-800' },
  assembled: { label: 'Assembled', cls: 'bg-sky-50 text-sky-800' },
  resale:    { label: 'Resale',    cls: 'bg-violet-50 text-violet-800' },
}

export default function StockClient({ stock }: { stock: StockRow[] }) {
  const router = useRouter()
  const [openId, setOpenId]   = useState<string | null>(null)
  const [delta, setDelta]     = useState('')
  const [note, setNote]       = useState('')
  const [error, setError]     = useState('')
  const [saving, setSaving]   = useState(false)

  function toggle(id: string) {
    setError('')
    setDelta('')
    setNote('')
    setOpenId(prev => (prev === id ? null : id))
  }

  async function save(productId: string) {
    setError('')
    const qty = Number(delta)
    if (delta.trim() === '' || !Number.isFinite(qty) || qty === 0) {
      setError('Enter a non-zero amount (e.g. 10 to add, -3 to remove).')
      return
    }
    setSaving(true)
    const res = await api.inventory.adjust({ productId, qty, note: note.trim() || undefined })
    if (!res.ok) { setError(res.error); setSaving(false); return }
    setSaving(false)
    setOpenId(null)
    router.refresh()
  }

  if (stock.length === 0) {
    return <p className="text-stone-400 text-sm">No products yet. Add some in the catalog first.</p>
  }

  return (
    <ul className="space-y-2">
      {stock.map(row => {
        const badge = CLASS_BADGE[row.costClass]
        const open  = openId === row.productId
        return (
          <li key={row.productId} className="bg-white rounded-2xl border border-stone-100 shadow-sm">
            <button
              type="button"
              onClick={() => toggle(row.productId)}
              className="w-full flex items-center gap-3 px-4 py-3 text-left active:bg-stone-50 rounded-2xl"
            >
              <div className="flex-1 min-w-0">
                <p className="font-medium text-stone-800 truncate">{row.name}</p>
                <span className={`inline-block mt-0.5 rounded-full px-2 py-0.5 text-xs font-medium ${badge.cls}`}>{badge.label}</span>
              </div>
              <span className="shrink-0 text-right">
                <span className="block text-lg font-semibold tabular-nums text-stone-800">{row.onHand}</span>
                <span className="block text-xs text-stone-400">on hand</span>
                {row.reserved > 0 && (
                  <span className="block text-xs text-stone-400 tabular-nums">
                    reserved {row.reserved} · free{' '}
                    <span className={row.free < 0 ? 'font-medium text-red-600' : ''}>{row.free}</span>
                  </span>
                )}
              </span>
            </button>

            {open && (
              <div className="border-t border-stone-100 px-4 py-3 space-y-2">
                <div className="flex items-end gap-2">
                  <label className="block w-28">
                    <span className="text-stone-500 text-xs">Change (± units)</span>
                    <input
                      value={delta}
                      onChange={e => setDelta(e.target.value)}
                      inputMode="numeric"
                      placeholder="e.g. -3"
                      className="w-full rounded-lg border border-stone-200 px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-amber-700"
                    />
                  </label>
                  <label className="block flex-1">
                    <span className="text-stone-500 text-xs">Note (optional)</span>
                    <input
                      value={note}
                      onChange={e => setNote(e.target.value)}
                      placeholder="e.g. physical count"
                      className="w-full rounded-lg border border-stone-200 px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-amber-700"
                    />
                  </label>
                </div>
                {error && <p className="text-sm text-red-600">{error}</p>}
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => save(row.productId)}
                    disabled={saving}
                    className="rounded-lg bg-amber-800 px-3 py-1.5 text-sm font-medium text-white disabled:bg-stone-300"
                  >
                    {saving ? 'Saving…' : 'Record adjustment'}
                  </button>
                  <button onClick={() => toggle(row.productId)} className="text-sm text-stone-500">Cancel</button>
                </div>
              </div>
            )}
          </li>
        )
      })}
    </ul>
  )
}

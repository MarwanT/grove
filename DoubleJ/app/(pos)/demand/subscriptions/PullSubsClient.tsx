'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { api } from '@/lib/api/client'
import { foldDemandLines, type DemandLineInput } from '@/lib/domain/orders/lines'

export type SubLine = {
  id: string; customerId: string; customerName: string
  productId: string | null; productName: string | null; retailPrice: number | null
  qty: number
}

export default function PullSubsClient({ subs }: { subs: SubLine[] }) {
  const router = useRouter()
  const mappable = subs.filter(s => s.productId)
  const unmapped = subs.filter(s => !s.productId)

  // Per-line include flag + editable qty (mappable lines default to included).
  const [state, setState] = useState<Record<string, { include: boolean; qty: string }>>(
    () => Object.fromEntries(mappable.map(s => [s.id, { include: true, qty: String(s.qty) }])),
  )
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const setLine = (id: string, patch: Partial<{ include: boolean; qty: string }>) =>
    setState(prev => ({ ...prev, [id]: { ...prev[id], ...patch } }))

  const chosen = mappable.filter(s => state[s.id]?.include && Number(state[s.id]?.qty) > 0)

  async function handlePull() {
    setError('')
    if (chosen.length === 0) { setError('Select at least one subscription to pull.'); return }

    // Group chosen lines into one demand order per customer, then fold repeated
    // products within each order (order_items is one row per product per order, so
    // pushing duplicates would trip the unique constraint and roll the pull back).
    const byCustomer = new Map<string, DemandLineInput[]>()
    for (const s of chosen) {
      const items = byCustomer.get(s.customerId) ?? []
      items.push({ productId: s.productId!, qty: Number(state[s.id].qty), unitPrice: s.retailPrice })
      byCustomer.set(s.customerId, items)
    }
    const orders = [...byCustomer.entries()].map(([customerId, items]) => ({
      customerId, items: foldDemandLines(items),
    }))

    setSaving(true)
    const res = await api.demand.pullSubs({ orders })
    if (!res.ok) { setError(res.error); setSaving(false); return }
    router.push('/demand')
    router.refresh()
  }

  if (subs.length === 0) {
    return <p className="text-stone-400 text-sm">No active subscriptions. Add them in Settings → Customers.</p>
  }

  return (
    <div className="space-y-4">
      <ul className="space-y-2">
        {mappable.map(s => (
          <li key={s.id} className="flex items-center gap-3 bg-white rounded-2xl border border-stone-100 shadow-sm px-4 py-3">
            <input
              type="checkbox"
              checked={state[s.id]?.include ?? false}
              onChange={e => setLine(s.id, { include: e.target.checked })}
              className="h-4 w-4 accent-amber-800"
            />
            <div className="flex-1 min-w-0">
              <p className="font-medium text-stone-800 truncate">{s.customerName}</p>
              <p className="text-stone-500 text-xs truncate">{s.productName}{s.retailPrice != null ? ` · $${s.retailPrice.toFixed(2)}` : ''}</p>
            </div>
            <label className="block w-20">
              <span className="text-stone-500 text-xs">Qty</span>
              <input
                value={state[s.id]?.qty ?? ''}
                onChange={e => setLine(s.id, { qty: e.target.value })}
                inputMode="numeric"
                className="w-full rounded-lg border border-stone-200 px-2 py-1.5 text-sm text-right focus:outline-none focus:ring-2 focus:ring-amber-700"
              />
            </label>
          </li>
        ))}
      </ul>

      {unmapped.length > 0 && (
        <div className="rounded-xl border border-stone-100 bg-stone-50 px-4 py-3">
          <p className="text-xs text-stone-500 mb-1">Skipped — no product mapped:</p>
          <p className="text-xs text-stone-400">{unmapped.map(s => s.customerName).join(', ')}</p>
        </div>
      )}

      {error && <p className="text-sm text-red-600">{error}</p>}

      <button
        onClick={handlePull}
        disabled={saving || chosen.length === 0}
        className="rounded-lg bg-amber-800 px-4 py-2 text-sm font-medium text-white disabled:bg-stone-300"
      >
        {saving ? 'Creating…' : `Create ${new Set(chosen.map(s => s.customerId)).size} order${new Set(chosen.map(s => s.customerId)).size === 1 ? '' : 's'}`}
      </button>
    </div>
  )
}

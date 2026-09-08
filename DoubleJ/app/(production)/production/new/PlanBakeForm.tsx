'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Trash2 } from 'lucide-react'
import { api } from '@/lib/api/client'
import { todayInBeirut } from '@/lib/utils'
import ProductPicker from '@/components/ProductPicker'
import { addProductToPlanLines, type PlanLine as Line, type PlanDemandProduct } from './planLines'

type Ref = { id: string; name: string }

const newLine = (): Line => ({ tempId: crypto.randomUUID(), productId: '', productName: '', qty: '' })
const fieldCls = 'w-full rounded-lg border border-stone-200 px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-amber-700'
const fmtDue = (d: string | null) =>
  d ? new Date(d + 'T00:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : null

export default function PlanBakeForm({
  products, initialLines, demand,
}: {
  products: Ref[]
  initialLines?: { productId: string; productName: string; qty: number }[]
  demand?: PlanDemandProduct[]
}) {
  const router = useRouter()
  // Beirut-aware (like PosClient/ReceiptForm): a naive UTC slice pre-fills YESTERDAY
  // when the form is opened between midnight and 2–3am Beirut.
  const today = todayInBeirut()

  const [bakeAt, setBakeAt]         = useState(today)
  const [prepAt, setPrepAt]         = useState('')
  const [kneadAt, setKneadAt]       = useState('')
  const [deliveryAt, setDeliveryAt] = useState('')
  const [note, setNote]             = useState('')
  const [lines, setLines]           = useState<Line[]>(
    initialLines && initialLines.length > 0
      ? initialLines.map(l => ({ tempId: crypto.randomUUID(), productId: l.productId, productName: l.productName, qty: String(l.qty) }))
      : [newLine()],
  )
  const [error, setError]           = useState('')
  const [saving, setSaving]         = useState(false)

  const setLine = (tempId: string, patch: Partial<Line>) =>
    setLines(prev => prev.map(l => (l.tempId === tempId ? { ...l, ...patch } : l)))
  const removeLine = (tempId: string) => setLines(prev => prev.filter(l => l.tempId !== tempId))

  const [expanded, setExpanded] = useState<string | null>(null)
  const addFromDemand = (productId: string, productName: string, qty: number) =>
    setLines(prev => addProductToPlanLines(prev, { productId, productName, qty }, () => crypto.randomUUID()))

  async function handleSave() {
    setError('')
    if (!bakeAt) { setError('Pick a bake date.'); return }
    const items: { productId: string; plannedQty: number }[] = []
    for (const l of lines) {
      if (!l.productId && l.qty.trim() === '') continue   // skip blank rows
      const qty = Number(l.qty)
      if (!l.productId || !(qty > 0)) {
        setError('Every product line needs a product and a quantity above zero.')
        return
      }
      items.push({ productId: l.productId, plannedQty: qty })
    }
    if (items.length === 0) { setError('Add at least one product to bake.'); return }

    setSaving(true)
    const res = await api.production.plan({
      bakeAt,
      prepAt:     prepAt || undefined,
      kneadAt:    kneadAt || undefined,
      deliveryAt: deliveryAt || undefined,
      note:       note.trim() || undefined,
      items,
    })
    if (!res.ok) { setError(res.error); setSaving(false); return }
    router.push(`/production/${res.data.bakeId}`)
    router.refresh()
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <label className="block">
          <span className="text-stone-500 text-xs">Bake date</span>
          <input type="date" value={bakeAt} onChange={e => setBakeAt(e.target.value)} className={fieldCls} />
        </label>
        <label className="block">
          <span className="text-stone-500 text-xs">Delivery date (optional)</span>
          <input type="date" value={deliveryAt} onChange={e => setDeliveryAt(e.target.value)} className={fieldCls} />
        </label>
        <label className="block">
          <span className="text-stone-500 text-xs">Prep date (optional)</span>
          <input type="date" value={prepAt} onChange={e => setPrepAt(e.target.value)} className={fieldCls} />
        </label>
        <label className="block">
          <span className="text-stone-500 text-xs">Knead date (optional)</span>
          <input type="date" value={kneadAt} onChange={e => setKneadAt(e.target.value)} className={fieldCls} />
        </label>
      </div>

      <label className="block">
        <span className="text-stone-500 text-xs">Note (optional)</span>
        <input value={note} onChange={e => setNote(e.target.value)} className={fieldCls} placeholder="e.g. Saturday market batch" />
      </label>

      {demand && demand.length > 0 && (
        <div className="rounded-xl border border-amber-100 bg-amber-50/40 p-3">
          <p className="text-sm font-medium text-stone-700">What&apos;s needed — from open orders</p>
          <p className="mt-0.5 mb-2 text-xs text-stone-400">
            Tap a product to add its shortfall, or open it and tap an order to add just that one. Quantities stay editable below.
          </p>
          <ul className="space-y-1.5">
            {demand.map(p => {
              const isOpen = expanded === p.productId
              return (
                <li key={p.productId} className="rounded-lg border border-amber-100 bg-white">
                  <div className="flex items-center gap-2 px-3 py-2">
                    <button type="button" onClick={() => setExpanded(isOpen ? null : p.productId)} className="min-w-0 flex-1 text-left">
                      <span className="font-medium text-stone-800">{p.name}</span>
                      <span className="block text-xs text-stone-400 tabular-nums">
                        on hand {p.onHand} · reserved {p.reserved} · free{' '}
                        <span className={p.free < 0 ? 'font-medium text-red-600' : ''}>{p.free}</span>
                      </span>
                    </button>
                    {p.toBake > 0 ? (
                      <button type="button" onClick={() => addFromDemand(p.productId, p.name, p.toBake)}
                        className="shrink-0 rounded-lg bg-amber-800 px-2.5 py-1 text-xs font-medium text-white">
                        + Bake {p.toBake}
                      </button>
                    ) : (
                      <span className="shrink-0 text-xs font-medium text-emerald-600">covered ✓</span>
                    )}
                    <button type="button" onClick={() => setExpanded(isOpen ? null : p.productId)}
                      className="shrink-0 text-xs text-stone-400">
                      {p.orders.length} order{p.orders.length === 1 ? '' : 's'} {isOpen ? '▲' : '▼'}
                    </button>
                  </div>
                  {isOpen && (
                    <ul className="divide-y divide-stone-50 border-t border-amber-100">
                      {p.orders.map(o => (
                        <li key={o.orderId} className="flex items-center gap-2 px-3 py-1.5 text-sm">
                          <span className="min-w-0 flex-1 truncate text-stone-600">
                            {o.customerName} <span className="text-stone-400">#{o.orderNumber}</span>
                            {o.neededBy && <span className="text-stone-400"> · due {fmtDue(o.neededBy)}</span>}
                          </span>
                          <span className="shrink-0 tabular-nums text-stone-500">{o.open}</span>
                          <button type="button" onClick={() => addFromDemand(p.productId, p.name, o.open)}
                            className="shrink-0 rounded border border-amber-200 px-2 py-0.5 text-xs text-amber-800">
                            + add
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      )}

      <div className="rounded-xl border border-stone-200 p-3">
        <span className="text-sm font-medium text-stone-700">What are you baking?</span>
        <div className="mt-2 space-y-2">
          {lines.map(l => (
            <div key={l.tempId} className="flex items-end gap-2">
              <div className="flex-1">
                <ProductPicker
                  label="Product"
                  value={l.productId || null}
                  valueLabel={l.productName}
                  products={products}
                  onSelect={(id, nm) => setLine(l.tempId, { productId: id, productName: nm })}
                />
              </div>
              <label className="block w-24">
                <span className="text-stone-500 text-xs">Qty</span>
                <input value={l.qty} onChange={e => setLine(l.tempId, { qty: e.target.value })} inputMode="numeric" className={fieldCls} />
              </label>
              <button type="button" onClick={() => removeLine(l.tempId)} className="mb-1 p-1.5 text-stone-400 hover:text-red-600">
                <Trash2 size={16} />
              </button>
            </div>
          ))}
        </div>
        <button type="button" onClick={() => setLines(prev => [...prev, newLine()])} className="mt-2 rounded-lg border border-stone-200 px-2 py-1 text-xs text-stone-600 hover:bg-stone-50">
          + Add product
        </button>
        <p className="mt-2 text-xs text-stone-400">Only baked (produced) products can be planned. Resale &amp; made-to-order items aren&apos;t baked into stock.</p>
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}

      <button onClick={handleSave} disabled={saving} className="rounded-lg bg-amber-800 px-4 py-2 text-sm font-medium text-white disabled:bg-stone-300">
        {saving ? 'Saving…' : 'Plan bake'}
      </button>
    </div>
  )
}

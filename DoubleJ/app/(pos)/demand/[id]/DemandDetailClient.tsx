'use client'

import { useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Trash2 } from 'lucide-react'
import { api } from '@/lib/api/client'
import { foldDemandLines } from '@/lib/domain/orders/lines'
import { openOf, orderDisplayStatus, type OrderDisplayStatus } from '@/lib/domain/orders/status'
import { updateDemandOrderSchema } from '@/lib/domain/orders/schema'
import { translateDemandIssue } from '@/lib/domain/orders/translateDemandIssue'
import ProductPicker from '@/components/ProductPicker'

export type DetailItem = {
  id: string; productId: string; productName: string
  qty: number; unitPrice: number | null; fulfilledQty: number; missingQty: number
}
export type DemandDetail = {
  id: string; orderNumber: number; customerName: string
  neededBy: string | null; deliveryAddress: string | null; addressIsDefault: boolean
  note: string | null; deliveredAt: string | null; cancelledAt: string | null
  items: DetailItem[]
}
type ProductRow = { id: string; name: string; retail_price: number | null }
type EditLine = { tempId: string; productId: string; productName: string; qty: string; price: string }

const fieldCls = 'w-full rounded-lg border border-stone-200 px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-amber-700'
const fmtDate = (d: string | null) =>
  d ? new Date(d + (d.length === 10 ? 'T00:00:00' : '')).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) : null

export default function DemandDetailClient({ order, products }: { order: DemandDetail; products: ProductRow[] }) {
  const router = useRouter()
  const priceById = useMemo(() => new Map(products.map(p => [p.id, p.retail_price])), [products])
  const productRefs = useMemo(() => products.map(p => ({ id: p.id, name: p.name })), [products])

  const isCancelled = !!order.cancelledAt
  const isDelivered = !!order.deliveredAt
  const isOpen = !isCancelled && !isDelivered
  // A real handover moved stock + posted revenue; "Undo delivery" would only null
  // delivered_at and leave those un-reversed (a wedged order). Offer undo only for
  // the "Mark delivered (no stock)" case, where nothing was fulfilled.
  const handedOver = order.items.some(i => i.fulfilledQty > 0)
  const hasMissing = order.items.some(i => i.missingQty > 0)
  // The domain's own derivations, not inline re-derivations — the badge ternary and a
  // private openOfLine had already drifted into duplicates of status.ts (round 22).
  const openOfLine = (i: DetailItem) => openOf(i)
  const anyOpen = order.items.some(i => openOfLine(i) > 0)
  const linesLocked = handedOver || hasMissing   // replace_order_items refuses either
  const BADGES: Record<OrderDisplayStatus, { label: string; cls: string }> = {
    cancelled:   { label: 'Cancelled',   cls: 'bg-red-50 text-red-600' },
    delivered:   { label: 'Delivered',   cls: 'bg-emerald-50 text-emerald-700' },
    unfulfilled: { label: 'Unfulfilled', cls: 'bg-orange-50 text-orange-700' },
    open:        { label: 'Open',        cls: 'bg-amber-50 text-amber-800' },
  }
  const badge = BADGES[orderDisplayStatus({ deliveredAt: order.deliveredAt, cancelledAt: order.cancelledAt, lines: order.items })]
  const total = order.items.reduce((s, i) => s + Number(i.qty) * Number(i.unitPrice ?? 0), 0)

  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function patch(body: Parameters<typeof api.demand.update>[1], onOk?: () => void) {
    setError(''); setBusy(true)
    const res = await api.demand.update(order.id, body)
    if (!res.ok) { setError(res.error); setBusy(false); return }
    setBusy(false)
    if (onOk) onOk(); else router.refresh()
  }

  // ── edit items ──
  const [editing, setEditing] = useState(false)
  const [editLines, setEditLines] = useState<EditLine[]>([])
  function startEdit() {
    setError('')
    setEditLines(order.items.map(i => ({
      tempId: crypto.randomUUID(), productId: i.productId, productName: i.productName,
      qty: String(i.qty), price: i.unitPrice != null ? String(i.unitPrice) : '',
    })))
    setEditing(true)
  }
  const setEL = (tempId: string, p: Partial<EditLine>) =>
    setEditLines(prev => prev.map(l => (l.tempId === tempId ? { ...l, ...p } : l)))
  function pickEditProduct(tempId: string, id: string, name: string) {
    const price = priceById.get(id)
    setEL(tempId, { productId: id, productName: name, price: price != null ? String(price) : '' })
  }
  async function saveItems() {
    setError('')
    const raw: { productId: string; qty: number; unitPrice?: number | null }[] = []
    for (const l of editLines) {
      if (!l.productId && l.qty.trim() === '') continue
      const qty = Number(l.qty)
      if (!l.productId || !(qty > 0)) { setError('Every line needs a product and a quantity above zero.'); return }
      const price = l.price.trim() === '' ? null : Number(l.price)
      if (price != null && !(price >= 0)) { setError('Price must be zero or more.'); return }
      raw.push({ productId: l.productId, qty, unitPrice: price })
    }
    // Fold repeated products so two edit rows for the same product don't trip the
    // order_items unique constraint (they'd otherwise 409/roll the edit back).
    const items = foldDemandLines(raw)
    if (items.length === 0) { setError('An order needs at least one product.'); return }
    // The §1 dry-run: the REAL schema over the exact payload, refused with a named
    // sentence HERE — a fractional qty or over-cap note used to round-trip and come
    // back as raw zod path text.
    const parsed = updateDemandOrderSchema.safeParse({ items })
    if (!parsed.success) {
      const names = items.map(it => productRefs.find(p => p.id === it.productId)?.name ?? '')
      setError(translateDemandIssue(parsed.error.issues[0], names))
      return
    }
    await patch({ items }, () => { setEditing(false); router.refresh() })
  }

  // ── fulfil (record handover) ──
  // Sell the order's remaining lines as a handover sale: draws the pool down
  // (produced items), sets fulfilled_qty, and marks the order delivered — all
  // atomically via record_sale. Prices come from the order lines.
  //
  // ONE sale id per handover, reused on retry: if the server committed but the
  // response was lost, retrying with the same id hits record_sale's
  // on-conflict-do-nothing instead of double-posting revenue + stock. The id is
  // cleared once a handover succeeds so the next one gets a fresh key.
  const handoverId = useRef<string | null>(null)
  async function recordHandover() {
    setError(''); setBusy(true)
    const lines = order.items
      .map(i => ({ productId: i.productId, qty: openOfLine(i), unitPrice: i.unitPrice ?? 0 }))
      .filter(l => l.qty > 0)
    if (lines.length === 0) { setError('Nothing left to fulfil.'); setBusy(false); return }
    if (!handoverId.current) handoverId.current = crypto.randomUUID()
    const res = await api.sales.record({ id: handoverId.current, currency: 'usd', orderId: order.id, lines })
    if (!res.ok) {
      // Keep the id for a retry, and refresh so a committed-but-errored attempt
      // reveals the delivered state instead of tempting a fresh (double) handover.
      setError(res.error); setBusy(false); router.refresh(); return
    }
    handoverId.current = null
    setBusy(false); router.refresh()
  }

  // ── delete ──
  const [confirmDelete, setConfirmDelete] = useState(false)
  async function handleDelete() {
    setError(''); setBusy(true)
    const res = await api.demand.delete(order.id)
    if (!res.ok) { setError(res.error); setBusy(false); setConfirmDelete(false); return }
    router.push('/demand'); router.refresh()
  }

  // ── mark unfulfilled (missing) ──
  const [missingMode, setMissingMode] = useState(false)
  const [missingQtys, setMissingQtys] = useState<Record<string, string>>({})
  function startMissing() {
    setError('')
    setMissingQtys(Object.fromEntries(order.items.filter(i => openOfLine(i) > 0).map(i => [i.id, String(openOfLine(i))])))
    setMissingMode(true)
  }
  const [confirmWriteOff, setConfirmWriteOff] = useState(false)
  async function markMissing(lines: { orderItemId: string; qty: number }[]) {
    if (lines.length === 0) { setError('Nothing to mark missing.'); return }
    setError(''); setBusy(true)
    const res = await api.demand.markMissing(order.id, { lines })
    // A stale line id now comes back as a 409 ("this order changed — reload"), never
    // silent success — refresh so the cashier sees the real state either way.
    if (!res.ok) { setError(res.error); setBusy(false); router.refresh(); return }
    setBusy(false); setMissingMode(false); setConfirmWriteOff(false); router.refresh()
  }
  function markLine(i: DetailItem) {
    const q = Number(missingQtys[i.id])
    if (!(q > 0)) { setError('Enter how many are missing.'); return }
    // The mini-form's §1 check: a fractional entry used to round-trip and come back
    // as raw zod path text (round 23 m2).
    if (!Number.isInteger(q)) { setError(`“${i.productName}” — quantities are whole numbers, no fractions.`); return }
    void markMissing([{ orderItemId: i.id, qty: q }])
  }
  const markWholeOrder = () =>
    void markMissing(order.items.filter(i => openOfLine(i) > 0).map(i => ({ orderItemId: i.id, qty: openOfLine(i) })))
  /** The decrement exit (round 22 m2): restore written-off quantities. */
  async function unmarkMissing(lines: { orderItemId: string; qty: number }[]) {
    setError(''); setBusy(true)
    const res = await api.demand.unmarkMissing(order.id, { lines })
    if (!res.ok) { setError(res.error); setBusy(false); router.refresh(); return }
    setBusy(false); router.refresh()
  }

  const meta = [
    order.neededBy && `Due ${fmtDate(order.neededBy)}`,
    order.deliveryAddress && `${order.addressIsDefault ? 'Default: ' : ''}${order.deliveryAddress}`,
  ].filter(Boolean) as string[]

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-3 flex-wrap">
        <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${badge.cls}`}>{badge.label}</span>
        {meta.length > 0 && <span className="text-sm text-stone-500">{meta.join(' · ')}</span>}
      </div>
      {order.note && <p className="text-sm text-stone-600">{order.note}</p>}

      {/* items */}
      <div className="rounded-xl border border-stone-200 overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-stone-50 text-stone-500 text-xs">
            <tr>
              <th className="text-left font-medium px-3 py-2">Product</th>
              <th className="text-right font-medium px-3 py-2">Qty</th>
              <th className="text-right font-medium px-3 py-2">Unit</th>
              <th className="text-right font-medium px-3 py-2">Total</th>
            </tr>
          </thead>
          <tbody>
            {order.items.map(i => (
              <tr key={i.id} className="border-t border-stone-100">
                <td className="px-3 py-2 text-stone-800">
                  {i.productName}
                  {(i.fulfilledQty > 0 || i.missingQty > 0) && (
                    <span className="block text-xs text-stone-400">
                      {[
                        i.fulfilledQty > 0 ? `${i.fulfilledQty} delivered` : null,
                        i.missingQty > 0 ? `${i.missingQty} missing` : null,
                        openOfLine(i) > 0 ? `${openOfLine(i)} left` : null,
                      ].filter(Boolean).join(' · ')}
                      {/* The write-off's exit (a fat-tap, or the customer showed up
                          after all) — restores the line's claim, no stock/revenue. */}
                      {i.missingQty > 0 && isOpen && (
                        <button
                          onClick={() => void unmarkMissing([{ orderItemId: i.id, qty: i.missingQty }])}
                          disabled={busy}
                          className="ml-2 text-orange-700 underline disabled:opacity-50"
                        >Undo missing</button>
                      )}
                    </span>
                  )}
                </td>
                <td className="px-3 py-2 text-right tabular-nums text-stone-600">{Number(i.qty)}</td>
                <td className="px-3 py-2 text-right tabular-nums text-stone-600">{i.unitPrice != null ? `$${i.unitPrice.toFixed(2)}` : '—'}</td>
                <td className="px-3 py-2 text-right tabular-nums text-stone-800">{i.unitPrice != null ? `$${(i.qty * i.unitPrice).toFixed(2)}` : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {total > 0 && <p className="text-sm text-stone-500">Total: <span className="font-medium text-stone-800">${total.toFixed(2)}</span></p>}

      {error && <p className="text-sm text-red-600">{error}</p>}

      {/* actions */}
      {!editing && (
        <div className="flex flex-wrap items-center gap-3">
          {isOpen && (
            <>
              {anyOpen && (
                <button onClick={recordHandover} disabled={busy} className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-medium text-white disabled:bg-stone-300">
                  Record handover
                </button>
              )}
              {anyOpen && <button onClick={() => patch({ delivered: true })} disabled={busy} className="text-sm text-stone-500 hover:underline">Mark delivered (no stock)</button>}
              {!linesLocked && <button onClick={startEdit} className="text-sm text-amber-800 hover:underline">Edit items</button>}
              {anyOpen && !missingMode && <button onClick={startMissing} disabled={busy} className="text-sm text-orange-700 hover:underline">Mark unfulfilled</button>}
              {anyOpen && <button onClick={() => patch({ cancelled: true })} disabled={busy} className="text-sm text-red-600 hover:underline">Cancel order</button>}
            </>
          )}
          {isDelivered && (
            handedOver
              ? <span className="text-sm text-stone-400">Delivered via handover (stock + revenue recorded)</span>
              : <button onClick={() => patch({ delivered: false })} disabled={busy} className="text-sm text-stone-500 hover:underline">Undo delivery</button>
          )}
          {isCancelled && (
            <button onClick={() => patch({ cancelled: false })} disabled={busy} className="text-sm text-stone-500 hover:underline">Uncancel</button>
          )}
          {/* Delete only when no sale references the order: handedOver means a recorded
              sale, which the server refuses to delete. Offering it then would 409 and
              steer to Cancel, which is hidden for resolved orders. */}
          {!handedOver && (confirmDelete ? (
            <span className="flex items-center gap-2 text-sm">
              <span className="text-stone-500">Delete this order?</span>
              <button onClick={handleDelete} disabled={busy} className="rounded-lg bg-red-600 px-3 py-1.5 text-white">Confirm</button>
              <button onClick={() => setConfirmDelete(false)} className="text-stone-500">Cancel</button>
            </span>
          ) : (
            <button onClick={() => setConfirmDelete(true)} className="text-sm text-stone-400 hover:text-red-600 hover:underline">Delete</button>
          ))}
        </div>
      )}

      {missingMode && (
        <div className="rounded-xl border border-orange-200 bg-orange-50/40 p-3 space-y-2">
          <span className="text-sm font-medium text-stone-700">Mark unfulfilled</span>
          <p className="text-xs text-stone-400">A no-show, or a reserved loaf sold to a walk-in. Releases the order&apos;s claim — no stock or revenue changes.</p>
          <div className="space-y-2">
            {order.items.filter(i => openOfLine(i) > 0).map(i => (
              <div key={i.id} className="flex items-center gap-3">
                <span className="flex-1 text-sm text-stone-700">{i.productName} <span className="text-stone-400">({openOfLine(i)} left)</span></span>
                <input value={missingQtys[i.id] ?? ''} onChange={e => setMissingQtys(p => ({ ...p, [i.id]: e.target.value }))} inputMode="numeric"
                  className="w-20 rounded-lg border border-stone-200 px-2 py-1.5 text-sm text-right focus:outline-none focus:ring-2 focus:ring-orange-500" />
                <button onClick={() => markLine(i)} disabled={busy} className="rounded-lg border border-orange-300 px-2 py-1 text-xs font-medium text-orange-700 disabled:opacity-50">Mark missing</button>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {/* Confirmed, like Delete two lines up: one un-confirmed tap used to write
                off the whole order AND lock Edit/Cancel/handover behind it. */}
            {confirmWriteOff ? (
              <>
                <span className="text-xs text-stone-600">
                  Write off every remaining item? The order will show as unfulfilled.
                </span>
                <button onClick={markWholeOrder} disabled={busy} className="rounded-lg bg-orange-600 px-3 py-1.5 text-sm font-medium text-white disabled:bg-stone-300">Yes, write off</button>
                <button onClick={() => setConfirmWriteOff(false)} className="text-sm text-stone-500">Keep</button>
              </>
            ) : (
              <button onClick={() => setConfirmWriteOff(true)} disabled={busy} className="rounded-lg bg-orange-600 px-4 py-2 text-sm font-medium text-white disabled:bg-stone-300">Mark whole order unfulfilled</button>
            )}
            <button onClick={() => { setMissingMode(false); setConfirmWriteOff(false) }} className="text-sm text-stone-500">Cancel</button>
          </div>
        </div>
      )}

      {editing && (
        <div className="rounded-xl border border-stone-200 p-3 space-y-2">
          <span className="text-sm font-medium text-stone-700">Edit items</span>
          <div className="space-y-2">
            {editLines.map(l => (
              <div key={l.tempId} className="flex items-end gap-2">
                <div className="flex-1">
                  <ProductPicker label="Product" value={l.productId || null} valueLabel={l.productName} products={productRefs}
                    onSelect={(id, nm) => pickEditProduct(l.tempId, id, nm)} />
                </div>
                <label className="block w-16"><span className="text-stone-500 text-xs">Qty</span>
                  <input value={l.qty} onChange={e => setEL(l.tempId, { qty: e.target.value })} inputMode="numeric" className={fieldCls} /></label>
                <label className="block w-20"><span className="text-stone-500 text-xs">Price</span>
                  <input value={l.price} onChange={e => setEL(l.tempId, { price: e.target.value })} inputMode="decimal" className={fieldCls} /></label>
                <button type="button" onClick={() => setEditLines(prev => prev.filter(x => x.tempId !== l.tempId))} className="mb-1 p-1.5 text-stone-400 hover:text-red-600">
                  <Trash2 size={16} />
                </button>
              </div>
            ))}
          </div>
          <button type="button" onClick={() => setEditLines(prev => [...prev, { tempId: crypto.randomUUID(), productId: '', productName: '', qty: '', price: '' }])} className="rounded-lg border border-stone-200 px-2 py-1 text-xs text-stone-600 hover:bg-stone-50">
            + Add product
          </button>
          <div className="flex items-center gap-2 pt-1">
            <button onClick={saveItems} disabled={busy} className="rounded-lg bg-amber-800 px-4 py-2 text-sm font-medium text-white disabled:bg-stone-300">
              {busy ? 'Saving…' : 'Save items'}
            </button>
            <button onClick={() => setEditing(false)} className="text-sm text-stone-500">Cancel</button>
          </div>
        </div>
      )}
    </div>
  )
}

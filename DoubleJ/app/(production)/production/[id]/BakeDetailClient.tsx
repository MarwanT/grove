'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Trash2 } from 'lucide-react'
import { api } from '@/lib/api/client'
import ProductPicker from '@/components/ProductPicker'

export type DetailItem = {
  id: string; productId: string; productName: string
  plannedQty: number; producedQty: number
  unitCost: number | null        // snapshot, once produced
  plannedUnitCost: number        // live estimate, shown before production
}
/** False for a cashier: the cost column and totals are omitted entirely rather than
 *  rendered as $0.00, which would read as "this bake cost nothing". */
export type BakeDetail = {
  id: string; bakeNumber: number; status: string
  bakeAt: string; prepAt: string | null; kneadAt: string | null; deliveryAt: string | null; note: string | null
  items: DetailItem[]
}
type Ref = { id: string; name: string }
type EditLine = { tempId: string; productId: string; productName: string; qty: string }

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  planning:    { label: 'Planning',    cls: 'bg-stone-100 text-stone-600' },
  in_progress: { label: 'In progress', cls: 'bg-amber-50 text-amber-800' },
  done:        { label: 'Done',        cls: 'bg-emerald-50 text-emerald-700' },
  cancelled:   { label: 'Cancelled',   cls: 'bg-red-50 text-red-600' },
}
const fieldCls = 'w-full rounded-lg border border-stone-200 px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-amber-700'
const fmtDate = (d: string | null) =>
  d ? new Date(d + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) : null

export default function BakeDetailClient(
  { bake, showCost = true, products }: { bake: BakeDetail; showCost?: boolean; products: Ref[] },
) {
  const router = useRouter()
  const badge = STATUS_BADGE[bake.status] ?? STATUS_BADGE.planning
  const hasProduced = bake.items.some(i => i.producedQty > 0)
  const remainingOf = (i: DetailItem) => Math.max(Number(i.plannedQty) - Number(i.producedQty), 0)
  const anyRemaining = bake.items.some(i => remainingOf(i) > 0)
  const batchCost   = bake.items.reduce((s, i) => s + Number(i.producedQty) * (i.unitCost ?? 0), 0)
  const plannedCost = bake.items.reduce((s, i) => s + Number(i.plannedQty) * i.plannedUnitCost, 0)

  // ── record production ──
  // Input defaults = qty still outstanding per line.
  const freshProduce = () =>
    Object.fromEntries(bake.items.map(i => [i.id, remainingOf(i) > 0 ? String(remainingOf(i)) : '']))
  const [produce, setProduce] = useState<Record<string, string>>(freshProduce)
  const [recording, setRecording] = useState(false)
  const [error, setError] = useState('')
  // ONE idempotency key per production run, held in state so it can be released in
  // the resync below (mutating a ref during render is disallowed). Minted on the
  // first tap and REUSED across a double-tap, an in-flight retry, or a committed-
  // but-errored retry — record_bake_production no-ops a same-id replay. It's
  // released together with the button ONLY when produced_qty advances (the refresh
  // landing). Releasing on success instead would reopen a window where a tap before
  // the refresh lands mints a fresh id and double-stocks.
  const [runId, setRunId] = useState<string | null>(null)
  // When the refreshed props land after a commit: reset the inputs so a now-complete
  // line's stale value can't be resubmitted, re-enable the button, and retire the run
  // id — all together, atomically (adjust state during render).
  const producedSig = bake.items.map(i => `${i.id}:${i.producedQty}`).join('|')
  const [syncedSig, setSyncedSig] = useState(producedSig)
  if (producedSig !== syncedSig) {
    setSyncedSig(producedSig)
    setProduce(freshProduce())
    setRunId(null)
    setRecording(false)
  }

  async function handleRecord() {
    setError('')
    const items = bake.items
      .filter(i => remainingOf(i) > 0)
      .map(i => ({ bakeItemId: i.id, producedQty: Number(produce[i.id]) }))
      .filter(x => Number.isFinite(x.producedQty) && x.producedQty > 0)
    if (items.length === 0) { setError('Enter how many you baked for at least one product.'); return }
    setRecording(true)
    // LATENT FINDING (accepted, defense-in-depth deferred): the id mint is not
    // concurrency-safe on its own. Two handleRecord runs in the SAME tick would both
    // read runId===null and mint two different ids → two production_runs → double
    // stock. That can't happen today — the only trigger is this one onClick button,
    // which is disabled while `recording`, and separate taps are separate macrotasks.
    // The guarantee therefore rests on `disabled={recording}`, NOT on the run-id
    // logic. If you ever add a SECOND trigger for handleRecord (an Enter-key handler,
    // a "record all remaining" shortcut, a spinner overlay that drops `disabled`),
    // add a synchronous re-entry lock (a ref set before this await) first.
    const id = runId ?? crypto.randomUUID()
    if (!runId) setRunId(id)
    const res = await api.production.record(bake.id, { runId: id, items })
    // On error keep the run id + inputs and do NOT refresh: a retry re-sends the
    // identical payload under the same id (the server no-ops if it already
    // committed). Refreshing would advance the state and reopen a double window.
    if (!res.ok) { setError(res.error); setRecording(false); return }
    // Success: keep the button disabled AND the id retained until the refresh lands;
    // the resync block above releases both when produced_qty advances — closing the
    // post-success / pre-refresh double-tap and distinct-record windows.
    router.refresh()
  }

  // ── edit plan (only before anything is produced) ──
  const [editing, setEditing] = useState(false)
  const [editLines, setEditLines] = useState<EditLine[]>([])
  const [savingPlan, setSavingPlan] = useState(false)
  function startEdit() {
    setError('')
    setEditLines(bake.items.map(i => ({ tempId: crypto.randomUUID(), productId: i.productId, productName: i.productName, qty: String(i.plannedQty) })))
    setEditing(true)
  }
  const setEL = (tempId: string, patch: Partial<EditLine>) =>
    setEditLines(prev => prev.map(l => (l.tempId === tempId ? { ...l, ...patch } : l)))
  async function savePlan() {
    setError('')
    const items: { productId: string; plannedQty: number }[] = []
    for (const l of editLines) {
      if (!l.productId && l.qty.trim() === '') continue
      const qty = Number(l.qty)
      if (!l.productId || !(qty > 0)) { setError('Every line needs a product and a quantity above zero.'); return }
      items.push({ productId: l.productId, plannedQty: qty })
    }
    if (items.length === 0) { setError('A bake needs at least one product.'); return }
    setSavingPlan(true)
    const res = await api.production.updatePlan(bake.id, { items })
    if (!res.ok) { setError(res.error); setSavingPlan(false); return }
    setSavingPlan(false); setEditing(false)
    router.refresh()
  }

  // ── delete ──
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)
  async function handleDelete() {
    setError(''); setDeleting(true)
    const res = await api.production.delete(bake.id)
    if (!res.ok) { setError(res.error); setDeleting(false); setConfirmDelete(false); return }
    router.push('/production'); router.refresh()
  }

  const dates = [
    ['Prep', fmtDate(bake.prepAt)], ['Knead', fmtDate(bake.kneadAt)],
    ['Bake', fmtDate(bake.bakeAt)], ['Delivery', fmtDate(bake.deliveryAt)],
  ].filter(([, v]) => v) as [string, string][]

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-3">
        <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${badge.cls}`}>{badge.label}</span>
        <span className="text-sm text-stone-500">
          {dates.map(([k, v]) => `${k} ${v}`).join(' · ')}
        </span>
      </div>
      {bake.note && <p className="text-sm text-stone-600">{bake.note}</p>}

      {/* lines */}
      <div className="rounded-xl border border-stone-200 overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-stone-50 text-stone-500 text-xs">
            <tr>
              <th className="text-left font-medium px-3 py-2">Product</th>
              <th className="text-right font-medium px-3 py-2">Planned</th>
              <th className="text-right font-medium px-3 py-2">Baked</th>
              {showCost && <th className="text-right font-medium px-3 py-2">Unit cost</th>}
            </tr>
          </thead>
          <tbody>
            {bake.items.map(i => (
              <tr key={i.id} className="border-t border-stone-100">
                <td className="px-3 py-2 text-stone-800">{i.productName}</td>
                <td className="px-3 py-2 text-right tabular-nums text-stone-600">{Number(i.plannedQty)}</td>
                <td className="px-3 py-2 text-right tabular-nums font-medium text-stone-800">{Number(i.producedQty)}</td>
                {showCost && (
                  <td className="px-3 py-2 text-right tabular-nums text-stone-600">
                    {i.unitCost != null ? `$${i.unitCost.toFixed(2)}` : `~$${i.plannedUnitCost.toFixed(2)}`}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {showCost && (batchCost > 0 ? (
        <p className="text-sm text-stone-500">Batch cost so far: <span className="font-medium text-stone-800">${batchCost.toFixed(2)}</span></p>
      ) : plannedCost > 0 && (
        <p className="text-sm text-stone-500">Planned cost: <span className="font-medium text-stone-800">~${plannedCost.toFixed(2)}</span></p>
      ))}

      {error && <p className="text-sm text-red-600">{error}</p>}

      {/* record production */}
      {anyRemaining && !editing && bake.status !== 'cancelled' && (
        <div className="rounded-xl border border-stone-200 p-3 space-y-2">
          <span className="text-sm font-medium text-stone-700">Record production</span>
          <p className="text-xs text-stone-400">How many did you bake? This stocks the pool and snapshots the cost.</p>
          <div className="space-y-2">
            {bake.items.filter(i => remainingOf(i) > 0).map(i => (
              <div key={i.id} className="flex items-center gap-3">
                <span className="flex-1 text-sm text-stone-700">{i.productName} <span className="text-stone-400">({remainingOf(i)} left)</span></span>
                <input
                  value={produce[i.id] ?? ''}
                  onChange={e => setProduce(p => ({ ...p, [i.id]: e.target.value }))}
                  inputMode="numeric"
                  className="w-24 rounded-lg border border-stone-200 px-2 py-1.5 text-sm text-right focus:outline-none focus:ring-2 focus:ring-amber-700"
                />
              </div>
            ))}
          </div>
          <button onClick={handleRecord} disabled={recording} className="mt-1 rounded-lg bg-amber-800 px-4 py-2 text-sm font-medium text-white disabled:bg-stone-300">
            {recording ? 'Recording…' : 'Record production'}
          </button>
        </div>
      )}

      {/* edit plan / delete — only before anything is produced */}
      {!hasProduced && !editing && (
        <div className="flex items-center gap-3">
          <button onClick={startEdit} className="text-sm text-amber-800 hover:underline">Edit plan</button>
          {confirmDelete ? (
            <span className="flex items-center gap-2 text-sm">
              <span className="text-stone-500">Delete this bake?</span>
              <button onClick={handleDelete} disabled={deleting} className="rounded-lg bg-red-600 px-3 py-1.5 text-white">Confirm</button>
              <button onClick={() => setConfirmDelete(false)} className="text-stone-500">Cancel</button>
            </span>
          ) : (
            <button onClick={() => setConfirmDelete(true)} className="text-sm text-red-600 hover:underline">Delete bake</button>
          )}
        </div>
      )}

      {editing && (
        <div className="rounded-xl border border-stone-200 p-3 space-y-2">
          <span className="text-sm font-medium text-stone-700">Edit plan</span>
          <div className="space-y-2">
            {editLines.map(l => (
              <div key={l.tempId} className="flex items-end gap-2">
                <div className="flex-1">
                  <ProductPicker label="Product" value={l.productId || null} valueLabel={l.productName} products={products}
                    onSelect={(id, nm) => setEL(l.tempId, { productId: id, productName: nm })} />
                </div>
                <label className="block w-24">
                  <span className="text-stone-500 text-xs">Qty</span>
                  <input value={l.qty} onChange={e => setEL(l.tempId, { qty: e.target.value })} inputMode="numeric" className={fieldCls} />
                </label>
                <button type="button" onClick={() => setEditLines(prev => prev.filter(x => x.tempId !== l.tempId))} className="mb-1 p-1.5 text-stone-400 hover:text-red-600">
                  <Trash2 size={16} />
                </button>
              </div>
            ))}
          </div>
          <button type="button" onClick={() => setEditLines(prev => [...prev, { tempId: crypto.randomUUID(), productId: '', productName: '', qty: '' }])} className="rounded-lg border border-stone-200 px-2 py-1 text-xs text-stone-600 hover:bg-stone-50">
            + Add product
          </button>
          <div className="flex items-center gap-2 pt-1">
            <button onClick={savePlan} disabled={savingPlan} className="rounded-lg bg-amber-800 px-4 py-2 text-sm font-medium text-white disabled:bg-stone-300">
              {savingPlan ? 'Saving…' : 'Save plan'}
            </button>
            <button onClick={() => setEditing(false)} className="text-sm text-stone-500">Cancel</button>
          </div>
        </div>
      )}
    </div>
  )
}

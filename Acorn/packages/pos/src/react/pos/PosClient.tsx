'use client'

import { useEffect, useMemo, useState } from 'react'
import { Minus, Plus, Trash2, Check, TriangleAlert } from 'lucide-react'
import { formatUSD } from '../../core/money'
import { enqueueSale, listByStatus, retryFailedOne, discardFailed } from '../../core/offline'
import { drain, pokeOutbox, onOutboxChange } from '../../core/offline'
import type { OutboxRow } from '../../core/offline'
import { useOutbox } from '../providers/OutboxProvider'
import { useAcornPos } from '../providers'
import { oversellHits } from '../../core/flows'
import MenuPicker from './MenuPicker'
import SyncPill from './SyncPill'
import type { SectionRef } from '../../core/flows'

export type PosProduct = {
  id: string; name: string
  section_id: string | null
  retail_price: number | null
  /** Present only for products the host's stock port tracks (on-hand pool + soft reservations). */
  stock?: { onHand: number; reserved: number }
}
type CartLine = { productId: string; name: string; qty: number; price: string }

const fieldCls = 'rounded-lg border border-stone-200 px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-amber-700'

export default function PosClient({ products, sections, businessDate }: { products: PosProduct[]; sections: SectionRef[]; businessDate: string }) {
  const { online, queued, failed } = useOutbox()
  const { calendar, currencies } = useAcornPos()

  const [cart, setCart]         = useState<CartLine[]>([])
  const [currency, setCurrency] = useState<'usd' | 'lbp'>('usd')
  const [rate, setRate]         = useState('')
  const [discount, setDiscount] = useState('')
  const [tip, setTip]           = useState('')
  const [note, setNote]         = useState('')
  const [saleDate, setSaleDate] = useState(businessDate)   // default today; set earlier to register a past sale
  const [dateTouched, setDateTouched] = useState(false)       // only backdate if the baker actually picked a date
  const [saving, setSaving]     = useState(false)
  const [error, setError]       = useState('')
  const [flash, setFlash]       = useState('')
  // A walk-in dipping into stock reserved for orders is allowed but confirmed once.
  const [oversellArmed, setOversellArmed] = useState(false)

  const tracked = useMemo(
    () => new Map(products.filter(p => p.stock).map(p => [p.id, { id: p.id, name: p.name, ...p.stock! }])),
    [products],
  )
  const oversell = useMemo(
    () => oversellHits(cart.map(l => ({ productId: l.productId, qty: l.qty })), tracked),
    [cart, tracked],
  )

  // The needs-attention strip's rows (tabs-board precedent): each failed sale with its
  // reason and two per-row exits. Read straight from IndexedDB off the same change
  // signal the counts use — last_error finally has a reader.
  const [failedRows, setFailedRows] = useState<OutboxRow[]>([])
  const [confirmDiscard, setConfirmDiscard] = useState<number | null>(null)
  useEffect(() => {
    let alive = true
    const load = () => {
      void listByStatus('failed')
        .then(rows => { if (alive) setFailedRows(rows.sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0))) })
        .catch(() => {})
    }
    load()
    const unsub = onOutboxChange(load)
    return () => { alive = false; unsub() }
  }, [])

  /** What the customer was to be charged — computed from the payload (walk-in payloads
   *  carry no totalUsd; the server derives it the same way). */
  const failedTotal = (r: OutboxRow) => {
    const sub = r.payload.lines.reduce((s, l) => s + l.qty * l.unitPrice, 0)
    return Math.max(sub - (r.payload.discountUsd ?? 0), 0) + (r.payload.tipUsd ?? 0)
  }

  function add(p: PosProduct) {
    setFlash(''); setOversellArmed(false)
    setCart(prev => {
      const ex = prev.find(l => l.productId === p.id)
      if (ex) return prev.map(l => (l.productId === p.id ? { ...l, qty: l.qty + 1 } : l))
      return [...prev, { productId: p.id, name: p.name, qty: 1, price: p.retail_price != null ? String(p.retail_price) : '' }]
    })
  }
  const setLine = (id: string, patch: Partial<CartLine>) =>
    setCart(prev => prev.map(l => (l.productId === id ? { ...l, ...patch } : l)))
  const bump = (id: string, d: number) => {
    setOversellArmed(false)
    setCart(prev => prev.flatMap(l => {
      if (l.productId !== id) return [l]
      const q = l.qty + d
      return q <= 0 ? [] : [{ ...l, qty: q }]
    }))
  }
  const remove = (id: string) => { setOversellArmed(false); setCart(prev => prev.filter(l => l.productId !== id)) }

  const subtotal    = cart.reduce((s, l) => s + l.qty * (Number(l.price) || 0), 0)
  // Clamp discount/tip to non-negative so a typo like "-5" can't inflate the previewed total
  // above what's actually charged (the sent value clamps the same way).
  const discountNum = Math.max(Number(discount) || 0, 0)
  const total       = Math.max(subtotal - discountNum, 0)
  const tipNum      = Math.max(Number(tip) || 0, 0)
  const rateNum     = Number(rate) || 0

  // Enqueue-first: the sale is written to a durable on-device queue and confirmed
  // instantly; the drain pushes it to /api/sales whenever there's a connection.
  // Online and offline take the same path — no dual code, no round-trip to wait on.
  async function record() {
    setError(''); setFlash('')
    if (cart.length === 0) { setError('Cart is empty.'); return }
    // No imperative rate check here — the enqueue dry-run refuses an LBP sale with no
    // rate via the schema's own refine, translated to the same sentence (§1: a hand
    // copy of a schema rule is exactly what drifts).
    // First tap on an oversold cart arms the confirm; the second tap sells anyway.
    if (oversell.length > 0 && !oversellArmed) { setOversellArmed(true); return }

    // Today keeps its real ring-up instant; a past day is stamped at midday (the day is
    // what /stats + history group on) so it can't spill across the local midnight. An
    // untouched date is always "now" — so an always-on iPad crossing midnight doesn't
    // silently backdate a sale to the mount day.
    const occurredAt = (!dateTouched || saleDate === businessDate)
      ? new Date().toISOString() : calendar.middayUtcIso(saleDate)

    setSaving(true)
    try {
      const result = await enqueueSale({
        id:          crypto.randomUUID(),
        occurredAt,
        currency,
        usdLbpRate:  currency === 'lbp' ? rateNum : undefined,
        discountUsd: discountNum || undefined,
        tipUsd:      tipNum || undefined,
        note:        note.trim() || undefined,
        lines:       cart.map(l => ({ productId: l.productId, qty: l.qty, unitPrice: Number(l.price) || 0 })),
      }, cart.map(l => l.name))
      if (!result.ok) {
        // The store's dry-run refused — the sale was NOT queued and the server would
        // have said the same. Keep the cart so the cashier fixes the named line;
        // flashing "recorded" here is how poisoned rows used to be born.
        setSaving(false)
        setError(result.message)
        return
      }
    } catch (e) {
      setSaving(false)
      setError(e instanceof Error ? e.message : 'Could not save the sale.')
      return
    }
    setSaving(false)
    setFlash(`Sale recorded — ${formatUSD(total)}`)
    setCart([]); setDiscount(''); setTip(''); setNote(''); setSaleDate(businessDate); setDateTouched(false); setOversellArmed(false)
    pokeOutbox() // reflect the queued sale in the pill immediately
    void drain()
  }

  return (
    <div className="space-y-5">
      {/* connectivity + queue status */}
      <SyncPill online={online} queued={queued} failed={failed} />

      {/* Needs attention — sales the server refused (the tabs strip's sibling). Each row
          shows WHY and owns its two exits: Retry for the rare transient poison (an infra
          4xx), confirmed Discard for a sale the server can never take. Names come from
          lineNames captured at enqueue — the headline case is a product deleted after
          queueing, whose name no catalog lookup can recover. */}
      {failedRows.length > 0 && (
        <div className="rounded-2xl border border-red-300 bg-red-50 p-3 space-y-2">
          <p className="text-sm font-semibold text-red-800">
            {/* Explicit {' '}: the compiler dropped the literal space after the ternary
                here (verified in the rendered DOM — "saledidn't"), while the banner's
                identical-looking pattern kept its own. Empirical beats idiomatic. */}
            Needs attention — {failedRows.length} sale{failedRows.length === 1 ? '' : 's'}{' '}didn&apos;t record
          </p>
          <ul className="space-y-2">
            {failedRows.map(r => (
              <li key={r.seq} className="rounded-xl border border-red-200 bg-white px-3 py-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="min-w-0 truncate text-sm text-stone-800">
                    {(r.lineNames?.length ? r.lineNames : r.payload.lines.map(() => 'item')).join(', ')}
                  </span>
                  <span className="shrink-0 text-sm font-semibold tabular-nums">{formatUSD(failedTotal(r))}</span>
                </div>
                <p className="mt-0.5 text-xs text-red-700">{r.last_error ?? 'The server refused this sale.'}</p>
                <div className="mt-1.5 flex items-center gap-3">
                  {confirmDiscard === r.seq ? (
                    <>
                      <span className="text-xs text-stone-600">
                        Discard? This sale was never recorded — the money will not appear anywhere.
                      </span>
                      <button
                        onClick={() => { setConfirmDiscard(null); void discardFailed(r.seq!).then(() => pokeOutbox()) }}
                        className="rounded-lg bg-red-600 px-2.5 py-1 text-xs font-semibold text-white"
                      >Yes, discard</button>
                      <button onClick={() => setConfirmDiscard(null)} className="text-xs text-stone-500">Keep</button>
                    </>
                  ) : (
                    <>
                      <button
                        onClick={() => { void retryFailedOne(r.seq!).then(() => { pokeOutbox(); void drain() }) }}
                        className="rounded-lg border border-stone-300 px-2.5 py-1 text-xs font-semibold text-stone-700"
                      >Retry</button>
                      <button onClick={() => setConfirmDiscard(r.seq!)} className="text-xs font-semibold text-red-700 hover:underline">
                        Discard
                      </button>
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* menu picker (search + section tabs + tap-to-add), shared with tab detail */}
      <MenuPicker products={products} sections={sections} onAdd={add} />

      {/* cart */}
      <div className="rounded-2xl border border-stone-200 bg-white p-3">
        <p className="text-sm font-medium text-stone-700 mb-2">Cart</p>
        {cart.length === 0 ? (
          <p className="text-stone-400 text-sm py-4 text-center">Tap items above to start a sale.</p>
        ) : (
          <ul className="space-y-2">
            {cart.map(l => (
              <li key={l.productId} className="flex items-center gap-2">
                <span className="flex-1 min-w-0 truncate text-sm text-stone-800">{l.name}</span>
                <div className="flex items-center gap-1">
                  <button type="button" onClick={() => bump(l.productId, -1)} className="p-1 text-stone-500 hover:text-amber-800"><Minus size={15} /></button>
                  <span className="w-6 text-center text-sm tabular-nums">{l.qty}</span>
                  <button type="button" onClick={() => bump(l.productId, +1)} className="p-1 text-stone-500 hover:text-amber-800"><Plus size={15} /></button>
                </div>
                <label className="block w-20">
                  <input
                    value={l.price}
                    onChange={e => setLine(l.productId, { price: e.target.value })}
                    inputMode="decimal"
                    placeholder="0"
                    className={`${fieldCls} w-full text-right`}
                  />
                </label>
                <button type="button" onClick={() => remove(l.productId)} className="p-1 text-stone-400 hover:text-red-600"><Trash2 size={15} /></button>
              </li>
            ))}
          </ul>
        )}

        {/* currency + discount */}
        <div className="mt-3 grid grid-cols-2 gap-2">
          {currencies.secondary ? (
            <div className="flex rounded-lg border border-stone-200 overflow-hidden text-sm">
              <button type="button" onClick={() => setCurrency('usd')} className={`flex-1 py-1.5 ${currency === 'usd' ? 'bg-amber-800 text-white' : 'text-stone-600'}`}>USD</button>
              <button type="button" onClick={() => setCurrency('lbp')} className={`flex-1 py-1.5 ${currency === 'lbp' ? 'bg-amber-800 text-white' : 'text-stone-600'}`}>{currencies.secondary.code.toUpperCase()}</button>
            </div>
          ) : <div />}
          {currency === 'lbp' ? (
            <label className="block">
              <input value={rate} onChange={e => setRate(e.target.value)} inputMode="numeric" placeholder={`USD→${currencies.secondary?.code.toUpperCase() ?? 'LBP'} rate`} className={`${fieldCls} w-full`} />
            </label>
          ) : <div />}
          <label className="block">
            <span className="text-stone-500 text-xs">Discount ($)</span>
            <input value={discount} onChange={e => setDiscount(e.target.value)} inputMode="decimal" placeholder="0" className={`${fieldCls} w-full`} />
          </label>
          <label className="block">
            <span className="text-stone-500 text-xs">Tip ($)</span>
            <input value={tip} onChange={e => setTip(e.target.value)} inputMode="decimal" placeholder="0" className={`${fieldCls} w-full`} />
          </label>
          <label className="block">
            <span className="text-stone-500 text-xs">Date</span>
            <input
              type="date" value={dateTouched ? saleDate : businessDate} max={calendar.today()}
              onChange={e => { setSaleDate(e.target.value || businessDate); setDateTouched(true) }}
              className={`${fieldCls} w-full ${dateTouched && saleDate !== businessDate ? 'border-amber-400 text-amber-800' : ''}`}
            />
          </label>
          <label className="block">
            <span className="text-stone-500 text-xs">Name</span>
            <input value={note} onChange={e => setNote(e.target.value)} placeholder="e.g. customer — optional" className={`${fieldCls} w-full`} />
          </label>
        </div>
        {dateTouched && saleDate !== businessDate && (
          <p className="mt-2 text-xs text-amber-700">Backdating this sale to {calendar.formatSaleDate(calendar.middayUtcIso(saleDate))}.</p>
        )}

        {/* reserved-stock warning (non-blocking) */}
        {oversell.length > 0 && (
          <div className="mt-3 flex items-start gap-2 rounded-lg bg-orange-50 px-3 py-2 text-xs text-orange-800">
            <TriangleAlert size={14} className="mt-0.5 shrink-0" />
            <span>
              Dips into stock reserved for orders: {oversell.map(h => `${h.name} (${h.over})`).join(', ')}.
              {oversellArmed ? ' Tap “Sell anyway” to proceed.' : ' The order-holder may miss out.'}
            </span>
          </div>
        )}

        {/* total + record */}
        <div className="mt-3 flex items-center justify-between">
          <div>
            <span className="text-stone-500 text-sm">Total </span>
            <span className="text-lg font-semibold text-stone-900 tabular-nums">{formatUSD(total)}</span>
            {tipNum > 0 && (
              <span className="text-sm text-stone-500"> +tip {formatUSD(tipNum)} = <span className="font-medium text-stone-700 tabular-nums">{formatUSD(total + tipNum)}</span></span>
            )}
            {currency === 'lbp' && rateNum > 0 && (
              <span className="block text-xs text-stone-400 tabular-nums">≈ {Math.round((total + tipNum) * rateNum).toLocaleString()} LBP</span>
            )}
          </div>
          <button
            onClick={record}
            disabled={saving || cart.length === 0 || total <= 0}
            className={`rounded-lg px-4 py-2 text-sm font-medium text-white disabled:bg-stone-300 ${
              oversell.length > 0 && oversellArmed ? 'bg-orange-600' : 'bg-amber-800'
            }`}
          >
            {saving ? 'Recording…' : oversell.length > 0 && oversellArmed ? 'Sell anyway' : 'Record sale'}
          </button>
        </div>

        {error && <p className="text-sm text-red-600 mt-2">{error}</p>}
        {flash && <p className="text-sm text-emerald-700 mt-2 inline-flex items-center gap-1"><Check size={15} /> {flash}</p>}
      </div>
    </div>
  )
}

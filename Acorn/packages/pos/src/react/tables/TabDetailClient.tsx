'use client'

import { useEffect, useState } from 'react'
import { usePayment } from './usePayment'
import { useAcornPos } from '../providers'
import { getDB } from '../../core/offline'
import PaymentFields from './PaymentFields'
import { buildCheckoutInput } from '../../core/flows'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { Minus, Plus, Trash2, Pencil } from 'lucide-react'
import { formatUSD } from '../../core/money'
import { api } from '../../core/client'
import { attemptGate } from '../../core/client'
import { servedOf, isServed, waitingOf, num } from '../../core/tabs'
import { subtotalOf, lineTotalOf, isPayable } from '../../core/tabs'
import { TAB_LABEL_MAX } from '../../core/tabs'
import MenuPicker, { type MenuPickerProduct } from '../pos/MenuPicker'
import SaleDateEditor from '../pos/SaleDateEditor'
import type { SectionRef } from '../../core/flows'

export type TabItem = {
  id: string; productId: string | null; name: string; qty: number; unitPrice: number | null
  /** Units already carried to the table. Read-only here — see the note by `waiting` below. */
  deliveredQty: number
}
export type TabDetail = {
  id: string; label: string; status: 'open' | 'closed' | 'void'
  note: string | null; saleId: string | null
  openedAt: string; closedAt: string | null
  items: TabItem[]
}
export type TabSale = {
  occurred_at: string
  subtotal_usd: number; discount_usd: number; total_usd: number; tip_usd: number
  currency: 'usd' | 'lbp'; usd_lbp_rate: number | null
} | null
export type TabVersion = {
  id: string; occurredAt: string
  total: number; discount: number; tip: number; currency: string
  items: { qty: number; name: string }[]
}

const fieldCls = 'rounded-lg border border-stone-200 px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-amber-700'

export default function TabDetailClient({
  tab, products, sections, sale, versions, payments, businessDate,
}: {
  tab: TabDetail; products: MenuPickerProduct[]; sections: SectionRef[]; sale: TabSale
  versions: TabVersion[]; payments: TabVersion[]
  /** The business day a sale rung now belongs to — the default checkout date. */
  businessDate: string
}) {
  const router = useRouter()
  const [error, setError]   = useState('')
  const { calendar } = useAcornPos()
  const [checkout, setCheckout] = useState(false)
  const [confirmCancel, setConfirmCancel] = useState(false)
  const [saleDate, setSaleDate] = useState(businessDate)   // default today; set earlier to backdate the sale
  const [dateTouched, setDateTouched] = useState(false)       // only backdate if the baker actually picked a date
  const [splitMode, setSplitMode] = useState(false)
  // ALL payment state and rules live in the shared hook — fields, selection, the in-flight
  // flag (this surface's one busy flag for every server call, as before) and the
  // idempotency key with its lifecycle. This copy and the board's used to drift per rule.
  const pay = usePayment({ tabId: tab.id, items: tab.items, onError: setError })
  // Warm the DB handle on mount: this page doesn't run the board's boot, so the checkout
  // guard's getLocal used to be the FIRST getDB() of the document — a cold open on a weak
  // till could outlast the old 1.5s race and refuse to take money for being slow.
  useEffect(() => { void getDB().catch(() => {}) }, [])
  const { currency, setCurrency, rate, setRate, discount, setDiscount, tip, setTip,
          busy, setBusy, rateNum, discountNum, tipNum } = pay

  const subtotal = subtotalOf(tab)

  async function run(fn: () => Promise<{ ok: boolean; error?: string }>): Promise<boolean> {
    setBusy(true); setError('')
    const res = await fn()
    setBusy(false)
    if (!res.ok) { setError(res.error ?? 'Something went wrong'); return false }
    router.refresh()
    return true
  }

  /**
   * Every server edit answers the gate first (round 23 M1): these api.tabs.* calls
   * bypass the store, and the store's editGate cannot intercept them — a mid-attempt
   * server edit lands on a frozen local row and the post-resolve push silently reverts
   * it (money loss both directions). The gate reads device truth at tap time; the
   * ~ms await before setBusy is the price of not trusting mount-stale React state.
   */
  async function gated(fn: () => Promise<{ ok: boolean; error?: string }>): Promise<boolean> {
    const g = await attemptGate(tab.id)
    if (!g.ok) { setError(g.message); return false }
    return run(fn)
  }

  const addItem   = (p: MenuPickerProduct) => gated(() => api.tabs.addItem(tab.id, { productId: p.id }))
  const setQty    = (it: TabItem, qty: number) =>
    qty <= 0 ? gated(() => api.tabs.removeItem(tab.id, it.id))
             : gated(() => api.tabs.updateItem(tab.id, it.id, { qty }))
  const removeItem = (it: TabItem) => gated(() => api.tabs.removeItem(tab.id, it.id))

  async function cancelTab() {
    // Server-side cancel through the gate — the fresh device-truth read, not the
    // mount-stale pay.unresolved: voiding a tab whose payment is unresolved would
    // strand the recorded sale against a cancelled bill.
    const g = await attemptGate(tab.id)
    if (!g.ok) { setError(g.message); return }
    if (await run(() => api.tabs.update(tab.id, { cancel: true }))) router.push('/pos/tables')
  }

  async function confirmCheckout() {
    if (busy) return
    // Today (or an untouched date) → leave occurredAt unset (server stamps now()); only an
    // explicitly-picked past day → midday, so a pane left open across midnight can't backdate.
    const occurredAt = (!dateTouched || saleDate === businessDate) ? undefined : calendar.middayUtcIso(saleDate)
    // Validation IS the checkout schema, dry-run on the body the POST would carry — the
    // rate requirement, the money ceilings, any future bound, phrased for the keyboard.
    const v = buildCheckoutInput({ currency, rate, discount, tip, occurredAt })
    if (!v.ok) { setError(v.message); return }
    // ONE gate read answers BOTH device-truth questions: the attempt refusal (a
    // pending/committed attempt means paid lines may not be reflected yet — a full
    // checkout would charge them a second time) AND the unsynced-edits check below,
    // from the SAME row — one 8s fail-closed race, no TOCTOU between the answers.
    const g = await attemptGate(tab.id)
    if (!g.ok) { setError(g.message); return }
    if (g.local && g.local.sync !== 'clean') {
      setError('This table has unsynced changes on this device — open it on the Tables board and let them sync first.')
      return
    }
    // On success router.refresh() reloads to the closed → bill view.
    await run(() => api.tabs.checkout(tab.id, v.body))
  }

  async function confirmSplit() {
    if (busy) return
    // Validation (the pay schema, dry-run), the POST, the local mirror, the busy span and
    // the idempotency key all live in the hook's runPayFlow; this surface only decides
    // what happens AFTER a successful payment.
    setError('')
    const out = await pay.paySelected()
    // Every paid-* outcome is money taken: deferred and elsewhere already told the cashier
    // what happened through onError; the refresh shows the truth either way.
    if (out.startsWith('paid')) {
      pay.resetSplit(); setSplitMode(false)
      // The refresh shows the tab shrunk (or closed → bill if it's now empty).
      router.refresh()
    }
  }

  /** Settle an ambiguous attempt via the read-only probe — never re-charges. */
  async function handleResolve() {
    const out = await pay.resolveUnresolved()
    if (out === 'was-taken' || out === 'was-taken-deferred') {
      setError(''); pay.resetSplit(); setSplitMode(false)
      router.refresh()
    } else if (out === 'not-taken') {
      setError('That payment was never taken — you can pay again.')
    }
  }

  // ── Closed → the bill ──
  if (tab.status === 'closed') return <Bill tab={tab} subtotal={subtotal} sale={sale} versions={versions} payments={payments} />

  if (tab.status === 'void') {
    return (
      <div className="text-center py-12">
        <p className="text-stone-400">This tab was cancelled.</p>
        <Link href="/pos/tables" className="text-amber-800 hover:underline text-sm">Back to tables</Link>
      </div>
    )
  }

  // ── Open → edit + checkout ── numerics and the selection come pre-clamped from the hook.
  const total = Math.max(subtotal - discountNum, 0)
  const { splitTotal, splitCount } = pay

  // Units ordered but not yet carried out. Shown, never edited, on this screen: delivery
  // state is owned by the offline board, which reconciles a tab by REPLACING its whole item
  // set through `sync_tab`. A count written here would be silently overwritten by the next
  // board sync from this device — a value that keeps resetting itself, which is worse than
  // no control at all. So the bill view reports what the board recorded and says where to
  // change it.
  //
  // Shared `waitingOf`, so the two surfaces apply the same ARITHMETIC — not so they always
  // show the same number. This screen reads server rows and the board reads IndexedDB, so a
  // tab with unsynced marks disagrees by construction, and a `failed` tab disagrees until
  // someone retries it. Worth knowing before trusting this count over the board's.
  const waiting = waitingOf(tab)

  return (
    <>
      <div className="mb-3"><TabNameEditor tabId={tab.id} name={tab.label} /></div>

      {/* current items */}
      <div className="rounded-2xl border border-stone-200 bg-white p-3 mb-4">
        {tab.items.length === 0 ? (
          <p className="text-stone-400 text-sm py-3 text-center">No items yet — tap the menu below.</p>
        ) : (
          <ul className="space-y-2">
            {tab.items.map(it => (
              <li key={it.id} className="flex items-center gap-2">
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-stone-800 truncate">{it.name}</p>
                  <p className="text-xs text-stone-400 tabular-nums">
                    {it.unitPrice != null ? `${formatUSD(it.unitPrice)} each` : 'no price'}
                    {isServed(it)
                      ? <span className="ml-1.5 text-stone-500">· served</span>
                      : servedOf(it) > 0 &&
                        <span className="ml-1.5 font-medium text-amber-700">· {servedOf(it)}/{num(it.qty)} served</span>}
                  </p>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button onClick={() => setQty(it, it.qty - 1)} disabled={busy} className="w-7 h-7 rounded-full border border-stone-200 flex items-center justify-center disabled:opacity-40"><Minus size={14} /></button>
                  <span className="w-6 text-center text-sm tabular-nums">{num(it.qty)}</span>
                  <button onClick={() => setQty(it, it.qty + 1)} disabled={busy} className="w-7 h-7 rounded-full border border-stone-200 flex items-center justify-center disabled:opacity-40"><Plus size={14} /></button>
                </div>
                <span className="w-16 text-right text-sm tabular-nums text-stone-800">
                  {it.unitPrice != null ? formatUSD(lineTotalOf(it)) : '—'}
                </span>
                <button onClick={() => removeItem(it)} disabled={busy} className="w-7 h-7 text-stone-400 disabled:opacity-40 flex items-center justify-center" aria-label="Void line"><Trash2 size={15} /></button>
              </li>
            ))}
          </ul>
        )}
        {waiting > 0 && (
          <p className="mt-3 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
            <span className="font-semibold tabular-nums">{waiting} still to serve</span>
            {' · '}mark items served on the tables board.
          </p>
        )}
        <div className="mt-3 flex items-center justify-between border-t border-stone-100 pt-2">
          <span className="text-sm text-stone-500">Running total</span>
          <span className="text-lg font-semibold text-stone-900 tabular-nums">{formatUSD(subtotal)}</span>
        </div>
      </div>

      {error && <p className="text-sm text-red-600 mb-3">{error}</p>}

      {/* checkout panel or actions */}
      {checkout ? (
        <div className="rounded-2xl border border-amber-200 bg-amber-50/40 p-3 mb-4 space-y-3">
          <p className="text-sm font-medium text-stone-700">Checkout · {tab.label}</p>
          {/* Warn, never block — identical to the board's rule: the app must not stand
              between a customer and paying, and an unmarked line is far more often a
              missed tap than a missed plate. Present here because this screen can close
              a tab on its own, so without it the warning depended on which route the
              cashier happened to take. */}
          {waiting > 0 && (
            <p className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900">
              {waiting} item{waiting === 1 ? '' : 's'} still to serve — worth a glance at the table before you close.
            </p>
          )}
          <div className="flex items-center gap-2">
            <PaymentFields currency={currency} setCurrency={setCurrency} rate={rate} setRate={setRate}
              discount={discount} setDiscount={setDiscount} tip={tip} setTip={setTip} disabled={busy} />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-stone-500 text-sm">Date</span>
            <input
              type="date" value={dateTouched ? saleDate : businessDate} max={calendar.today()}
              onChange={e => { setSaleDate(e.target.value || businessDate); setDateTouched(true) }}
              className={`${fieldCls} ${dateTouched && saleDate !== businessDate ? 'border-amber-400 text-amber-800' : ''}`}
            />
            {dateTouched && saleDate !== businessDate && (
              <span className="text-xs text-amber-700">Backdating to {calendar.formatSaleDate(calendar.middayUtcIso(saleDate))}</span>
            )}
          </div>
          <div className="flex items-center justify-between">
            <div>
              <span className="text-stone-500 text-sm">Total </span>
              <span className="text-lg font-semibold text-stone-900 tabular-nums">{formatUSD(total)}</span>
              {tipNum > 0 && (
                <span className="text-sm text-stone-500"> +tip {formatUSD(tipNum)} = <span className="font-medium text-stone-700 tabular-nums">{formatUSD(total + tipNum)}</span></span>
              )}
              {currency === 'lbp' && rateNum > 0 && (
                <span className="block text-xs text-stone-400 tabular-nums">≈ {((total + tipNum) * rateNum).toLocaleString()} LBP</span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button onClick={() => setCheckout(false)} disabled={busy} className="text-sm text-stone-500">Back</button>
              <button onClick={confirmCheckout} disabled={busy || tab.items.length === 0 || !isPayable(total)} className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-medium text-white disabled:bg-stone-300">
                {busy ? 'Closing…' : 'Confirm & close'}
              </button>
            </div>
          </div>
        </div>
      ) : splitMode ? (
        <div className="rounded-2xl border border-amber-200 bg-amber-50/40 p-3 mb-4 space-y-3">
          <p className="text-sm font-medium text-stone-700">Split · pick items to pay now</p>
          <ul className="space-y-1.5">
            {tab.items.map(it => {
              // The hook's clamped view, so the row shows what would be charged.
              const n = pay.selShown(it.id)
              return (
                <li key={it.id} className="flex items-center gap-2 text-sm">
                  <span className="flex-1 min-w-0 truncate text-stone-700">
                    {it.name}<span className="text-stone-400"> · {it.unitPrice != null ? `${formatUSD(it.unitPrice)} ea` : 'no price'}</span>
                  </span>
                  <div className="flex items-center gap-1 shrink-0">
                    <button onClick={() => pay.bump(it, -1)} disabled={busy || n === 0} className="w-7 h-7 rounded-full border border-stone-200 flex items-center justify-center disabled:opacity-40"><Minus size={14} /></button>
                    <span className={`w-12 text-center tabular-nums ${n > 0 ? 'font-semibold text-amber-800' : 'text-stone-400'}`}>{n}/{num(it.qty)}</span>
                    <button onClick={() => pay.bump(it, +1)} disabled={busy || n >= num(it.qty)} className="w-7 h-7 rounded-full border border-stone-200 flex items-center justify-center disabled:opacity-40"><Plus size={14} /></button>
                  </div>
                </li>
              )
            })}
          </ul>
          {pay.unresolved ? (
            /* Same rule as the board: an unresolved attempt outranks every split action. */
            <div className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 space-y-2">
              <p className="text-sm font-medium text-amber-900">
                A payment on this table didn&apos;t get an answer — it may have been taken.
              </p>
              <button onClick={() => void handleResolve()} disabled={busy}
                className="rounded-lg bg-amber-800 px-3 py-1.5 text-sm font-medium text-white disabled:bg-stone-300">
                {busy ? 'Checking…' : 'Resolve'}
              </button>
            </div>
          ) : (<>
          <div className="flex items-center gap-2 border-t border-amber-100 pt-2">
            <PaymentFields currency={currency} setCurrency={setCurrency} rate={rate} setRate={setRate}
              discount={discount} setDiscount={setDiscount} tip={tip} setTip={setTip} disabled={busy} />
          </div>
          <div className="flex items-center justify-between">
            <div>
              <span className="text-stone-500 text-sm">Selected </span>
              <span className="text-lg font-semibold text-stone-900 tabular-nums">{formatUSD(splitTotal)}</span>
              <span className="text-xs text-stone-400"> · {splitCount} {splitCount === 1 ? 'item' : 'items'}</span>
            </div>
            <div className="flex items-center gap-2">
              <button onClick={() => { setSplitMode(false); pay.resetSplit() }} disabled={busy} className="text-sm text-stone-500">Cancel</button>
              <button onClick={confirmSplit} disabled={busy || splitCount === 0 || !isPayable(splitTotal)} className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-medium text-white disabled:bg-stone-300">
                {busy ? 'Paying…' : `Pay ${formatUSD(splitTotal + tipNum)}`}
              </button>
            </div>
          </div>
          </>)}
        </div>
      ) : (
        <div className="flex items-center gap-3 mb-4">
          <button onClick={() => setCheckout(true)} disabled={busy || tab.items.length === 0} className="rounded-lg bg-amber-800 px-4 py-2 text-sm font-medium text-white disabled:bg-stone-300">
            Checkout
          </button>
          <button onClick={() => { setSplitMode(true); pay.resetSplit(); setError('') }} disabled={busy || tab.items.length === 0} className="rounded-lg border border-amber-700 px-4 py-2 text-sm font-medium text-amber-800 disabled:opacity-40">
            Split
          </button>
          {confirmCancel ? (
            <span className="flex items-center gap-2 text-sm">
              <span className="text-stone-500">Cancel this tab? Items are discarded — no sale.</span>
              <button onClick={cancelTab} disabled={busy} className="rounded-lg bg-red-600 px-3 py-1.5 text-white disabled:bg-stone-300">Yes, cancel</button>
              <button onClick={() => setConfirmCancel(false)} disabled={busy} className="text-stone-500">Keep</button>
            </span>
          ) : (
            <button onClick={() => setConfirmCancel(true)} disabled={busy} className="text-sm text-red-600 hover:underline">Cancel tab</button>
          )}
        </div>
      )}

      {/* menu picker — tap to add */}
      {!splitMode && <MenuPicker products={products} sections={sections} onAdd={addItem} />}
    </>
  )
}

function Bill({ tab, subtotal, sale, versions, payments }: { tab: TabDetail; subtotal: number; sale: TabSale; versions: TabVersion[]; payments: TabVersion[] }) {
  const { calendar } = useAcornPos()
  const discount = sale?.discount_usd ?? 0
  const tip      = sale?.tip_usd ?? 0
  const total    = sale?.total_usd ?? Math.max(subtotal - discount, 0)
  const paid     = total + tip
  const isLbp    = sale?.currency === 'lbp'
  // A split-paid tab has several live sales AND empties tab_items as it pays, so the single `sale`
  // (its last split) + `tab.items` (now empty) don't tell the whole story. Show each payment's items
  // and the SUMMED grand total instead. A normal single checkout keeps the plain bill.
  const showParts = payments.length > 1 || (payments.length >= 1 && tab.items.length === 0)
  const grandPaid = payments.reduce((s, p) => s + p.total + p.tip, 0)
  return (
    <>
      <div className="flex items-center justify-between mb-1">
        <TabNameEditor tabId={tab.id} name={tab.label} />
        <span className="rounded-full bg-emerald-50 text-emerald-700 px-2 py-0.5 text-xs font-medium">Paid</span>
      </div>
      <p className="text-stone-400 text-xs mb-4">Bill — checked out, sale recorded.</p>

      {showParts ? (
        <div className="rounded-2xl border border-stone-200 bg-white p-4">
          <p className="text-xs uppercase tracking-wide text-stone-400 mb-3">
            Paid in {payments.length} {payments.length === 1 ? 'part' : 'parts'}
          </p>
          <ul className="space-y-3">
            {payments.map((p, i) => (
              <li key={p.id} className="text-sm border-b border-stone-50 pb-3 last:border-0 last:pb-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-stone-500 text-xs">Part {i + 1} · {calendar.formatSaleTime(p.occurredAt)}</span>
                  <span className="tabular-nums font-medium text-stone-800">{formatUSD(p.total + p.tip)}</span>
                </div>
                <p className="text-stone-600 truncate">{p.items.map(it => `${it.qty}× ${it.name}`).join(', ') || 'No items'}</p>
                {/* Each part is its own sale, so tip/date edit per part — acting on the right sale. */}
                <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                  <SaleDateEditor saleId={p.id} occurredAt={p.occurredAt} label="Edit date" className="text-xs text-stone-400" />
                  <TipEditor saleId={p.id} currentTip={p.tip} className="" />
                </div>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex items-center justify-between border-t border-stone-100 pt-2 font-semibold text-base">
            <span>Paid</span><span className="tabular-nums">{formatUSD(grandPaid)}</span>
          </div>
        </div>
      ) : (
        <div className="rounded-2xl border border-stone-200 bg-white p-4">
          <ul className="space-y-2">
            {tab.items.map(it => (
              <li key={it.id} className="flex items-center justify-between gap-2 text-sm">
                <span className="text-stone-700 truncate">{it.qty}× {it.name}</span>
                <span className="tabular-nums text-stone-800">{it.unitPrice != null ? formatUSD(lineTotalOf(it)) : '—'}</span>
              </li>
            ))}
          </ul>
          <div className="mt-3 border-t border-stone-100 pt-2 space-y-1 text-sm">
            <div className="flex items-center justify-between text-stone-500"><span>Subtotal</span><span className="tabular-nums">{formatUSD(subtotal)}</span></div>
            {discount > 0 && <div className="flex items-center justify-between text-stone-500"><span>Discount</span><span className="tabular-nums">− {formatUSD(discount)}</span></div>}
            {tip > 0 && <div className="flex items-center justify-between text-stone-500"><span>Tip</span><span className="tabular-nums">+ {formatUSD(tip)}</span></div>}
            <div className="flex items-center justify-between font-semibold text-base pt-1">
              <span>{tip > 0 ? 'Paid' : 'Total'}</span><span className="tabular-nums">{formatUSD(paid)}</span>
            </div>
            {isLbp && sale?.usd_lbp_rate != null && (
              <p className="text-right text-xs text-stone-400 tabular-nums">
                ≈ {(paid * sale.usd_lbp_rate).toLocaleString()} LBP @ {sale.usd_lbp_rate.toLocaleString()}/USD
              </p>
            )}
          </div>
        </div>
      )}

      {/* Single-payment bill: one Date + Tip editor on that sale. A split bill (showParts) edits
          tip/date per part in the breakdown above — the whole-bill editors would touch only the
          last split while the total sums all parts. */}
      {!showParts && tab.saleId && sale && (
        <div className="mt-4 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
          <span className="text-stone-500">Date: <span className="text-stone-700">{calendar.formatSaleDate(sale.occurred_at)} · {calendar.formatSaleTime(sale.occurred_at)}</span></span>
          <SaleDateEditor saleId={tab.saleId} occurredAt={sale.occurred_at} label="Edit" />
        </div>
      )}

      <div className="mt-4"><ReopenButton tabId={tab.id} /></div>
      {!showParts && <TipEditor saleId={tab.saleId} currentTip={tip} />}

      {versions.length > 0 && <Revisions versions={versions} />}

      <Link href="/pos/tables" className="mt-4 block text-sm text-amber-800 hover:underline">Done — back to tables</Link>
    </>
  )
}

/** Reopen a checked-out bill to correct it: supersedes the current sale (reverses revenue +
 *  produced inventory) and returns the tab to editable, then the page shows the editor again. */
function ReopenButton({ tabId }: { tabId: string }) {
  const router = useRouter()
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy]       = useState(false)
  const [error, setError]     = useState('')

  async function reopen() {
    setBusy(true); setError('')
    // Census site 7 of 8: defensive — closed+attempt is unmintable by every current
    // writer, and any legacy residue has the custodian's autonomous exit, so a refusal
    // here is temporary and truthful.
    const g = await attemptGate(tabId)
    if (!g.ok) { setBusy(false); setError(g.message); return }
    const res = await api.tabs.reopen(tabId)
    setBusy(false)
    if (!res.ok) { setError(res.error ?? 'Could not reopen the bill.'); return }
    router.refresh()   // tab is now open → re-renders the editor + checkout
  }

  if (!confirm) return (
    <button onClick={() => setConfirm(true)} className="text-sm text-amber-800 hover:underline">Reopen to edit</button>
  )
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-stone-500">Reopen to correct? It supersedes the current sale (kept as a revision).</span>
      <button onClick={() => void reopen()} disabled={busy} className="rounded-lg bg-amber-800 px-3 py-1.5 text-white disabled:bg-stone-300">
        {busy ? 'Reopening…' : 'Yes, reopen'}
      </button>
      <button onClick={() => setConfirm(false)} disabled={busy} className="text-stone-500">Cancel</button>
      {error && <span className="text-red-600">{error}</span>}
    </div>
  )
}

/** Prior (superseded) versions of this table's bill — the light audit trail. */
function Revisions({ versions }: { versions: TabVersion[] }) {
  return (
    <div className="mt-5">
      <p className="text-stone-400 text-xs uppercase tracking-wide mb-2">Revisions ({versions.length})</p>
      <ul className="space-y-2">
        {versions.map(v => (
          <li key={v.id} className="rounded-xl border border-stone-100 bg-stone-50/60 px-3 py-2 text-xs text-stone-500">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate">{v.items.map(i => `${i.qty}× ${i.name}`).join(', ') || 'No items'}</span>
              <span className="tabular-nums shrink-0">{formatUSD(v.total + v.tip)}</span>
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Add or correct the tip on a checked-out table. Tips are separate from revenue, so
 *  this just rewrites the sale's tip ledger entry (amend_sale_tip) — no re-post. */
function TipEditor({ saleId, currentTip, className = 'mt-4' }: { saleId: string | null; currentTip: number; className?: string }) {
  const router = useRouter()
  const [editing, setEditing] = useState(false)
  const [value, setValue]     = useState('')
  const [busy, setBusy]       = useState(false)
  const [error, setError]     = useState('')
  if (!saleId) return null

  async function save() {
    if (busy) return   // guard the Enter-key path (the button is disabled, the input isn't)
    setBusy(true); setError('')
    const res = await api.sales.amendTip(saleId!, Number(value) || 0)
    setBusy(false)
    if (!res.ok) { setError(res.error ?? 'Could not save the tip.'); return }
    setEditing(false)
    router.refresh()
  }

  if (!editing) return (
    <button
      onClick={() => { setValue(currentTip ? String(currentTip) : ''); setEditing(true) }}
      className={`${className} inline-block text-sm text-amber-800 hover:underline`}
    >
      {currentTip > 0 ? 'Edit tip' : 'Add a tip'}
    </button>
  )
  return (
    <div className={className}>
      <div className="flex items-center gap-2">
        <input
          autoFocus value={value} onChange={e => setValue(e.target.value)} inputMode="decimal" placeholder="Tip $"
          onKeyDown={e => { if (e.key === 'Enter') void save(); if (e.key === 'Escape') setEditing(false) }}
          className={`${fieldCls} w-24`}
        />
        <button onClick={() => void save()} disabled={busy} className="rounded-lg bg-emerald-700 px-3 py-1.5 text-sm font-medium text-white disabled:bg-stone-300">
          {busy ? 'Saving…' : 'Save tip'}
        </button>
        <button onClick={() => setEditing(false)} disabled={busy} className="text-sm text-stone-500">Cancel</button>
      </div>
      {error && <p className="mt-1 text-sm text-red-600">{error}</p>}
    </div>
  )
}

/** Editable tab name — works on an open OR checked-out tab (renaming a bill just relabels
 *  it; the sale is untouched). Tap the title to rename, like the board's inline rename. */
function TabNameEditor({ tabId, name }: { tabId: string; name: string }) {
  const router = useRouter()
  const [editing, setEditing] = useState(false)
  const [value, setValue]     = useState(name)
  const [busy, setBusy]       = useState(false)
  const [error, setError]     = useState('')

  async function save() {
    if (busy) return
    const v = value.trim()
    if (!v || v === name) { setEditing(false); return }
    setBusy(true); setError('')
    // Census site 8 of 8: a rename during an unresolved attempt is the mildest edit,
    // but the census closes at eight of eight — no surface answers privately.
    const g = await attemptGate(tabId)
    if (!g.ok) { setBusy(false); setError(g.message); return }
    const res = await api.tabs.update(tabId, { label: v })
    setBusy(false)
    if (!res.ok) { setError(res.error ?? 'Could not rename.'); return }
    setEditing(false)
    router.refresh()
  }

  if (!editing) return (
    <button
      onClick={() => { setValue(name); setEditing(true) }}
      className="group inline-flex items-center gap-2"
      aria-label="Rename tab"
    >
      <h1 className="text-xl font-semibold">{name}</h1>
      <Pencil size={14} className="text-stone-400 group-hover:text-stone-600" />
    </button>
  )
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <input
        autoFocus value={value} onChange={e => setValue(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter') void save(); if (e.key === 'Escape') setEditing(false) }}
        maxLength={TAB_LABEL_MAX} className={`${fieldCls} text-lg font-semibold`}
      />
      <button onClick={() => void save()} disabled={busy} className="rounded-lg bg-amber-800 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50">
        {busy ? 'Saving…' : 'Save'}
      </button>
      <button onClick={() => setEditing(false)} disabled={busy} className="text-sm text-stone-500">Cancel</button>
      {error && <span className="text-xs text-red-600">{error}</span>}
    </span>
  )
}

/** The currency toggle + rate + discount + tip inputs shared by the checkout and split
 *  panels — extracted so a change (validation, a new field) can't leave the two
 *  panels behaving differently. */

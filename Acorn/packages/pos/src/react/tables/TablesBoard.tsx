'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { api } from '../../core/client'
import { ChevronLeft, Minus, Plus, Trash2, Pencil, Check } from 'lucide-react'
import { formatUSD, lbpDue } from '../../core/money'
import { setOnDbBlocked } from '../../core/offline'
import {
  seedReference, reconcileFromServer, onTabsChange, pokeTabs,
  listOpenLocal, getLocal, listBySync, reopenLocal, openTab, addOrIncrement, stepDeliveredQty, markAllDelivered, removeItem, stepQty,
  ATTEMPT_EDIT_MSG, failedExit, type EditRefusal,
  cancelTab, checkoutLocal, renameTab, addCustomItem, moveItems,
} from '../../core/offline'
import { num, servedOf, isServed, waitingOf } from '../../core/tabs'
import { serverTabsSchema } from '../../core/tabs'
import { tabValidity, drainTabs } from '../../core/offline'
import { nextDbError, windowLockMessage, type DbError, type ReconcileOutcome } from '../../core/flows'
import { useAcornPos } from '../providers'
import LbpDue from './LbpDue'
import { usePayment } from './usePayment'
import PaymentFields from './PaymentFields'
import { subtotalOf, lineTotalOf, isPayable } from '../../core/tabs'
import { TAB_PRICE_MAX, TAB_LABEL_MAX, TAB_ITEM_LABEL_MAX } from '../../core/tabs'
import { idleBatch, startWrite, settleWrite, type WriteBatch } from '../../core/flows'
import type { LocalTab, LocalTabItem, RefProduct, RefSection } from '../../core/offline'
import MenuPicker from '../pos/MenuPicker'
import SyncPill from '../pos/SyncPill'
import { usePosBack } from '../pos/usePosBack'
import { useTabSync } from '../providers/TabSyncProvider'

/** The one message guard() raises, so it can retract exactly that and nothing else. */
const GUARD_ERROR = "Couldn't save that — try again."
// DbError and the boot-banner rule live in ./dbError (pure + unit-tested).
const fieldCls = 'rounded-lg border border-stone-200 px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-amber-700'
const sinceLabel = (iso: string) => {
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000))
  return mins < 60 ? `${mins}m` : `${Math.floor(mins / 60)}h ${mins % 60}m`
}


export default function TablesBoard({ products, sections, todayTotal, onQuickSale, businessDate }: {
  products: RefProduct[]; sections: RefSection[]
  /** The business day a sale rung now belongs to — the default checkout date. */
  businessDate: string
  todayTotal?: { revenue: number; count: number }
  onQuickSale?: () => void
}) {
  const { brand, calendar } = useAcornPos()
  const [tabs, setTabs]         = useState<LocalTab[]>([])
  // Closed tabs whose sync FAILED. Invisible everywhere else — the open list excludes them
  // and their pane is a read-only bill — yet they are exactly the bills that need a human:
  // the refusal path parks an unpostable sale here. Rendered as the "Needs attention" strip.
  const [stuck, setStuck]       = useState<LocalTab[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  /** One banner slot; `DbError.source` decides what may retract each message. */
  const [dbError, setDbError] = useState<DbError | null>(null)
  const [selected, setSelected] = useState<LocalTab | null>(null)
  const { online, queued, failed } = useTabSync()

  // Every notify() starts a read, and rapid served/qty taps fire one per write. Without a
  // generation stamp an earlier read can resolve after a later one and install the older
  // snapshot — the count visibly jumps backwards, and the +/- disabled states derived from
  // that render go wrong with it. A read that has been superseded by the time it resolves
  // drops its result instead.
  const readGen = useRef(0)
  const refresh = useCallback(async () => {
    const mine = ++readGen.current
    const [list, failed, sel] = await Promise.all([
      listOpenLocal(),
      listBySync('failed'),
      selectedId ? getLocal(selectedId) : Promise.resolve(undefined),
    ])
    if (mine !== readGen.current) return
    setTabs(list)
    // Only CLOSED bills: an open failed tab shows on its own card, and a VOID one can no
    // longer refuse sync (buildSendable sheds a cancelled tab's unsendable lines) — listing
    // states the Reopen button cannot act on made it a silent no-op.
    setStuck(failed.filter(t => failedExit(t) === 'stuck'))
    setSelected(sel ?? null)
  }, [selectedId])

  // Boot once: seed the reference menu, reconcile server open tabs, wire sync.
  useEffect(() => {
    let alive = true
    // Aborted on cleanup, and self-limiting: a request that never returns would otherwise
    // leave boot pending forever, and a payload that lands minutes late is too stale to adopt.
    // (It once held the tab-sync lock while waiting, which made this a deadlock guard; the
    // compare-and-swap replaced the lock, so the timeout is now about staleness only.)
    const ac = new AbortController()
    const timeout = setTimeout(() => ac.abort(), 15_000)
    ;(async () => {
      // No initTabSync() here: TabSyncProvider sits in the ROOT layout and starts the engine
      // on mount, so it is already running before this board exists. The call this replaces
      // carried a comment defending its placement — "sync would never start, and a full
      // service of edits would pile up dirty in IndexedDB" — describing a failure that
      // cannot happen, which is worse than no comment.
      setOnDbBlocked(() =>
        setDbError({ message: windowLockMessage(brand.name), source: 'read' }))
      try {
        // Seed and reconcile, overlapped — the seed is IndexedDB, the reconcile is network.
        //
        // No lock. The previous version held the drain's cross-window lock across fetch and
        // apply so no sync could land in between; that deadlocked when a blocked IndexedDB
        // upgrade made getDB() never resolve INSIDE the lock, and it still missed
        // applyPaidLines, which mutates outside it. reconcileFromServer instead snapshots each
        // tab's sync state before fetching and adopts only tabs provably unchanged since —
        // which covers both writers and cannot deadlock. See its docstring.
        // Recorded rather than set inline: the clear below retracts read/server errors once
        // boot succeeds, so setting the message here meant setting it and wiping it a line
        // later. The reconcile's own outcome has to decide.
        // The reconcile's ending, decided inside the fetcher, applied by nextDbError below.
        let outcome: ReconcileOutcome = 'silent'
        await Promise.all([
          seedReference(products, sections),
          reconcileFromServer(async () => {
            const res = await api.tabs.list(ac.signal)
            if (res.ok) {
              // Validate, don't cast: hydrateTabs coerces with Number(), so one row missing
              // qty would write NaN straight into IndexedDB — the exact poison every other
              // writer in the store now screens for, planted by the one entry point for
              // unvalidated network data. A body that fails validation is a SERVER fault,
              // and not the silent case: offline is routine, a server answering nonsense is
              // neither, and the board is about to run on state it could not check.
              const parsed = serverTabsSchema.safeParse(res.data)
              if (parsed.success) { outcome = 'applied'; return parsed.data }
              console.error('[pos] /api/tabs returned an unexpected body', parsed.error.issues.slice(0, 3))
              outcome = 'server'
            } else if (res.status === 401 || res.status === 403) {
              // Told apart from offline deliberately: otherwise an expired session renders a
              // normal-looking board built entirely from stale local state. The sync path
              // already surfaces this; the two halves of one feature should agree.
              outcome = 'auth'
            } else if (res.status != null) {
              // The server ANSWERED and it wasn't usable — 4xx or 5xx alike (a 429, a 404
              // from a route mismatch, a 500). Classify by shape, not by enumerating
              // statuses: the round-15 gap was exactly the class nobody listed. Silent is
              // reserved for never-reached (no status at all).
              console.warn('[pos] reconcile got an unusable answer:', res.status, res.error)
              outcome = 'server'
            } else {
              // Offline or aborted: skip the reconcile and run on IndexedDB, silently
              // (nextDbError makes the one exception for a device with no tabs at all).
              console.warn('[pos] reconcile skipped:', res.error)
            }
            return null
          }),
        ])
        if (!alive) return
        // Kick a drain pass now rather than waiting for the 15s poll: the custodian's
        // committed-mirror replay is what makes a reloaded device converge after a payment
        // whose mirror never landed, and "finishes automatically" should mean seconds.
        void drainTabs()
        // Deliberate belt-and-braces, not a missing dependency: seedReference and hydrateTabs
        // both notify on success today, so this is usually redundant — but "the board renders
        // what boot just loaded" should not rest on another module's internal choice to notify.
        // One IndexedDB read is the cheaper side of that trade.
        pokeTabs()
        // For nextDbError's fresh-device exception: with no SSR'd tabs, the reconcile is the
        // only source, and an empty board that silently hides live tables invites duplicates.
        const localTabCount = (await listOpenLocal()).length
        if (!alive) return
        setDbError(prev => nextDbError(prev, outcome, localTabCount))
      } catch (e) {
        // Without this the promised "real failure the UI can show" was still an unhandled
        // rejection and an empty board: no route error boundary, no unhandledrejection
        // handler, and the subscription below discards its promise too. A blocked upgrade
        // has a fix the user can act on, so it has to reach them.
        console.error('[pos] board boot failed', e)
        if (alive) setDbError({ message: e instanceof Error ? e.message : 'Local storage is unavailable.', source: 'read' })
      } finally {
        clearTimeout(timeout)
      }
    })()
    // Unregister on the way out: `onBlocked` is a module-level singleton, so leaving it set
    // pins this tree's setState closure alive and points a later blocked upgrade at a
    // component that is no longer rendering the message.
    return () => { alive = false; clearTimeout(timeout); ac.abort(); setOnDbBlocked(null) }
  }, [products, sections, brand.name])

  // Read from IndexedDB via the subscription (setState only in the callback). Re-subscribes
  // when the selection changes so refresh reads the right tab; pokeTabs() primes each read.
  useEffect(() => {
    // Catching here too: after boot, a failing refresh left the board rendering its last
    // good snapshot, so taps appeared to do nothing with no error anywhere. The boot
    // effect's comment named this gap; it was not closed.
    const unsub = onTabsChange(() => {
      refresh()
        // Clear on recovery, or the first transient failure leaves a red "reload the page"
        // banner up for the rest of the service even though every tap is landing.
        .then(() => setDbError(prev => (prev?.source === 'read' ? null : prev)))
        .catch(e => {
          console.error('[pos] reading local tabs failed', e)
          setDbError({ message: 'Local storage is unavailable — reload the page.', source: 'read' })
        })
    })
    pokeTabs()
    return unsub
  }, [refresh])

  // One banner, rendered by BOTH branches. It used to live only in the board's return, so
  // a refresh that failed while a tab was open — exactly when a tap "does nothing" and the
  // pane keeps rendering its last good snapshot — showed the user nothing at all.
  const dbErrorBanner = dbError && (
    <p className="mb-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm font-medium text-red-800">
      {dbError.message}
    </p>
  )

  // Clear both ids synchronously so leaving the detail doesn't flash the stale/void tab
  // before the async refresh() resolves.
  // Bumps readGen too: clearing the ids is not enough on its own, because a refresh already
  // in flight still matches the current generation when it resolves and calls
  // setSelected(staleTab) — re-opening the pane on a tab the cashier just cancelled. That is
  // the flash this function's own comment claims to prevent.
  const closeDetail = () => { readGen.current++; setSelectedId(null); setSelected(null) }
  usePosBack(selectedId !== null, closeDetail)   // browser Back → leave the tab detail
  if (selected) return (
    <div className="max-w-2xl mx-auto px-4 pt-6 pb-8">
      <button onClick={closeDetail} className="flex w-fit items-center gap-1 text-stone-500 text-sm mb-3">
        <ChevronLeft size={16} /> Tables
      </button>
      {dbErrorBanner}
      <TabPane key={selected.id} tab={selected} products={products} sections={sections} onDone={closeDetail} openTabs={tabs} online={online} businessDate={businessDate} />
    </div>
  )

  return (
    <div className="max-w-2xl mx-auto px-4 pt-6 pb-8">
      <div className="flex items-start justify-between gap-2 mb-3">
        <h1 className="text-xl font-semibold">POS</h1>
        {todayTotal && (
          <div className="text-right">
            <span className="block text-[11px] uppercase tracking-wide text-stone-400">{businessDate === calendar.today() ? 'Today' : calendar.formatDate(calendar.middayUtcIso(businessDate))}</span>
            <span className="text-sm font-semibold text-stone-800 tabular-nums">
              {formatUSD(todayTotal.revenue)} · {todayTotal.count} {todayTotal.count === 1 ? 'sale' : 'sales'}
            </span>
          </div>
        )}
      </div>
      {dbErrorBanner}
      <div className="mb-3 flex items-center justify-between gap-2">
        <SyncPill online={online} queued={queued} failed={failed} />
        <Link href="/pos/history" className="text-sm text-stone-500 hover:underline shrink-0">History →</Link>
      </div>
      {onQuickSale && (
        <button
          onClick={onQuickSale}
          className="mb-3 w-full rounded-xl border border-amber-200 bg-amber-50/50 py-2.5 text-sm font-medium text-amber-800 active:bg-amber-100"
        >
          + Quick sale (walk-in)
        </button>
      )}
      <OpenTab onOpen={label => {
        openTab(label)
          // Clear on success: this is the write that disproves a standing write error.
          // Clears only a write message: this write is what disproves it.
          .then(id => { setDbError(prev => (prev?.source === 'write' ? null : prev)); setSelectedId(id) })
          .catch(e => {
            console.error('[pos] opening a tab failed', e)
            setDbError({
              message: "Couldn't open that tab — this device's local storage refused the write.",
              source: 'write',
            })
          })
      }} />

      {tabs.length === 0 ? (
        <p className="text-stone-400 text-sm text-center py-10">No open tables. Open a tab above.</p>
      ) : (
        <ul className="space-y-2 mt-4">
          {tabs.map(t => {
            const waitingHere = waitingOf(t)
            return (
            <li key={t.id}>
              <button
                onClick={() => setSelectedId(t.id)}
                className="w-full flex items-center gap-3 bg-white rounded-2xl border border-stone-100 shadow-sm px-4 py-3 text-left active:bg-stone-50"
              >
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="font-medium text-stone-800 truncate">{t.label}</p>
                    {waitingHere > 0 && (
                      <span className="shrink-0 rounded-full bg-amber-100 text-amber-900 text-[11px] font-medium px-2 py-0.5 tabular-nums">
                        {waitingHere} waiting
                      </span>
                    )}
                  </div>
                  <p className="text-stone-500 text-xs truncate">
                    {t.items.map(i => `${num(i.qty)}× ${i.name}`).join(', ') || 'No items yet'}
                  </p>
                  {t.sync === 'failed' && t.lastError && (
                    // The pill's "N failed" finally says WHICH tab and why — without this the
                    // refusal message lived only in IndexedDB. CLOSED_ELSEWHERE can't leak
                    // here: those tabs are closed+clean and never in the open list.
                    <p className="text-red-600 text-xs truncate">{t.lastError}</p>
                  )}
                </div>
                <div className="text-right shrink-0">
                  <span className="block text-sm font-semibold text-stone-800 tabular-nums">{formatUSD(subtotalOf(t))}</span>
                  <span className="block text-xs text-stone-400">opened {sinceLabel(t.openedAt)}</span>
                </div>
              </button>
            </li>
          )})}
        </ul>
      )}

      {stuck.length > 0 && (
        <div className="mt-4 space-y-2">
          <p className="text-xs font-semibold text-red-700">Needs attention — bills that can&apos;t sync</p>
          {stuck.map(t => (
            <div key={t.id} className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3">
              <div className="flex items-center justify-between gap-3">
                <p className="font-medium text-stone-800 text-sm truncate">{t.label}</p>
                <button
                  // Through guard-like handling, not a bare `void`: a discarded rejection
                  // makes a failed tap look like nothing happened (this file's own rule).
                  onClick={() => reopenLocal(t.id).then(
                    // Both halves of the contract: a write success retracts a write-sourced
                    // message (one blip used to pin the banner for the whole service and,
                    // because write outranks everything in nextDbError, suppress every
                    // later boot message too).
                    () => setDbError(prev => (prev?.source === 'write' ? null : prev)),
                    e => {
                      console.error('[pos] reopen failed', e)
                      setDbError({ message: "Couldn't reopen that bill — try again.", source: 'write' })
                    },
                  )}
                  className="shrink-0 rounded-lg border border-red-300 bg-white px-3 py-1 text-xs font-medium text-red-800 active:bg-red-100"
                >Reopen to fix</button>
              </div>
              {t.lastError && <p className="mt-1 text-xs text-red-700">{t.lastError}</p>}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function OpenTab({ onOpen }: { onOpen: (label: string) => void }) {
  const [label, setLabel] = useState('')
  const open = () => { const l = label.trim(); if (l) { onOpen(l); setLabel('') } }
  return (
    <div className="bg-white rounded-2xl border border-stone-100 shadow-sm p-3">
      <label className="block text-stone-500 text-xs mb-1">Open a tab</label>
      <div className="flex items-center gap-2">
        <input value={label} onChange={e => setLabel(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') open() }}
          maxLength={TAB_LABEL_MAX} placeholder="Table 4, or a name" className={`${fieldCls} w-full`} />
        <button onClick={open} disabled={!label.trim()}
          className="shrink-0 inline-flex items-center gap-1 rounded-lg bg-amber-800 text-white text-sm font-medium px-3 py-1.5 disabled:opacity-50 active:bg-amber-900">
          <Plus size={14} /> Open
        </button>
      </div>
    </div>
  )
}

// ── The inline tab pane: open editor → checkout → bill (all local-first) ──────
function TabPane({ tab, products, sections, onDone, openTabs, online, businessDate }: {
  tab: LocalTab; products: RefProduct[]; sections: RefSection[]; onDone: () => void
  openTabs: LocalTab[]; online: boolean; businessDate: string
}) {
  const router = useRouter()
  const [checkout, setCheckout] = useState(false)
  const [confirmCancel, setConfirmCancel] = useState(false)
  const { calendar, currencies } = useAcornPos()
  const [saleDate, setSaleDate] = useState(businessDate)   // default today; set earlier to backdate the sale
  const [dateTouched, setDateTouched] = useState(false)       // only backdate if the baker actually picked a date
  const [error, setError]       = useState('')
  const [editingName, setEditingName] = useState(false)
  const [nameDraft, setNameDraft]     = useState('')
  const [splitMode, setSplitMode] = useState(false)
  // ALL payment state and rules live in the shared hook — the fields, the selection, the
  // in-flight flag, the idempotency key and its lifecycle. This surface and the bill view
  // used to hand-roll them in parallel, and every money rule drifted per copy.
  const pay = usePayment({ tabId: tab.id, items: tab.items, onError: setError })
  const { currency, setCurrency, rate, setRate, discount, setDiscount, tip, setTip,
          busy: splitBusy, rateNum, discountNum, tipNum } = pay
  // Lines whose stepper is pinned open even though they are fully served. Tapping the
  // "Served" pill used to reset the count to 0, which made a mis-tap cost one tap per
  // unit to rebuild. Revealing the stepper at its current count is non-destructive: the
  // only way down is now deliberate. It collapses again three ways: tapping the count,
  // stepping back up to the full quantity, or leaving the detail (TabPane unmounts, and
  // you always return to the board before opening another tab). So a finished line always
  // reads as "Served" unless someone is actively adjusting it.
  //
  // Entries are never pruned, deliberately. A line can leave the tab four ways — voided,
  // stepped to qty 0, paid off in a split, or moved — and an earlier fix pruned exactly one
  // of them while claiming to be "the one action that removes a line", which was false. The
  // entries are unreachable either way: nothing reads `adjusting[id]` for a line that is not
  // in `tab.items`, and the map dies with the pane. Partial pruning implied a completeness
  // it did not have, so it is gone rather than extended to all four.
  const [adjusting, setAdjusting] = useState<Record<string, boolean>>({})
  /** Groups guard()'s overlapping writes so neither a stale success nor a stale failure lies. */
  const batch = useRef<WriteBatch>(idleBatch)
  /**
   * Every local mutation on this pane goes through here.
   *
   * Chain any follow-up INSIDE the argument so it is skipped when the write fails, and don't
   * reintroduce a bare `void` — a discarded rejection makes a failed tap look like nothing
   * happened.
   *
   * The message retracts on the next batch of writes that settles cleanly, and only ever its
   * own: a blanket clear would wipe the validation errors confirmCheckout sets synchronously
   * immediately before guard() resolves ("Enter the USD→LBP rate"), erasing the message a
   * moment after showing it. Without any retraction, one transient IndexedDB blip left a red
   * banner up for the rest of the service while every subsequent tap landed fine.
   *
   * The cause is logged as well as shown: on a till nobody will attach a debugger to,
   * "Couldn't save that" with the error dropped gives no way to tell a quota error from a
   * blocked upgrade from an aborted transaction.
   */
  const guard = <T,>(p: Promise<T>): void => {
    // Batched, not sequence-keyed: see writeBatch.ts. Keying on "only the newest write may
    // speak" fixed a stale SUCCESS clearing a real failure, but silenced the stale FAILURE
    // too — tap two lines, let the first genuinely fail, and no banner appeared at all.
    batch.current = startWrite(batch.current)
    p.then(
      () => {
        const { batch: next, action } = settleWrite(batch.current, true)
        batch.current = next
        if (action === 'clear') setError(prev => (prev === GUARD_ERROR ? '' : prev))
      },
      e => {
        console.error('[pos] tab mutation failed', e)
        const { batch: next, action } = settleWrite(batch.current, false)
        batch.current = next
        if (action === 'show') setError(GUARD_ERROR)
      },
    )
  }

  /**
   * guard() for the store's user-edit mutators. A REFUSAL is a value, not a failure:
   * the batch treats it as a clean write (nothing broke on this device), but the cashier
   * hears why nothing happened — the store is the only layer that can see an attempt
   * written by another window, so its refusal must reach the screen, not vanish into a
   * silent no-op. 'not-open' stays quiet, matching cancelTab's double-tap case.
   */
  const guardEdit = (p: Promise<EditRefusal | null>): void => {
    guard(p.then(refusal => {
      if (refusal === 'attempt-unresolved') setError(ATTEMPT_EDIT_MSG)
    }))
  }

  const saveName = () => guardEdit(renameTab(tab.id, nameDraft).then(r => {
    if (!r) setEditingName(false)   // a refused rename keeps the editor open — nothing saved
    return r
  }))

  const subtotal = subtotalOf(tab)
  const waiting  = waitingOf(tab)

  if (tab.status === 'closed') {
    const c = tab.checkout
    const discountUsd = c?.discountUsd ?? 0
    const tipUsd = c?.tipUsd ?? 0
    const total = Math.max(subtotal - discountUsd, 0)
    const paid = total + tipUsd
    const isLbp = c?.currency === 'lbp'
    return (
      <>
        <div className="flex items-center justify-between mb-1">
          <h1 className="text-xl font-semibold">{tab.label}</h1>
          <span className="rounded-full bg-emerald-50 text-emerald-700 px-2 py-0.5 text-xs font-medium">Paid</span>
        </div>
        <p className="text-stone-400 text-xs mb-4">Bill — checked out.</p>
        <div className="rounded-2xl border border-stone-200 bg-white p-4">
          <ul className="space-y-2">
            {tab.items.map(it => (
              <li key={it.id} className="flex items-center justify-between gap-2 text-sm">
                <span className="text-stone-700 truncate">{num(it.qty)}× {it.name}</span>
                <span className="tabular-nums text-stone-800">{it.unitPrice != null ? formatUSD(lineTotalOf(it)) : '—'}</span>
              </li>
            ))}
          </ul>
          <div className="mt-3 border-t border-stone-100 pt-2 space-y-1 text-sm">
            <Row label="Subtotal" value={formatUSD(subtotal)} />
            {discountUsd > 0 && <Row label="Discount" value={`− ${formatUSD(discountUsd)}`} />}
            {tipUsd > 0 && <Row label="Tip" value={`+ ${formatUSD(tipUsd)}`} />}
            <div className="flex items-center justify-between font-semibold text-base pt-1">
              <span>{tipUsd > 0 ? 'Paid' : 'Total'}</span><span className="tabular-nums">{formatUSD(paid)}</span>
            </div>
            {isLbp && c?.usdLbpRate != null && (
              <p className="text-right text-xs text-stone-400 tabular-nums">≈ {lbpDue(total, tipUsd, c.usdLbpRate, currencies.secondary?.cashStep).toLocaleString()} LBP @ {c.usdLbpRate.toLocaleString()}/USD</p>
            )}
          </div>
        </div>
        <button onClick={onDone} className="mt-4 inline-block text-sm text-amber-800 hover:underline">Done — back to tables</button>
      </>
    )
  }

  if (tab.status === 'void') return (
    <div className="text-center py-12">
      <p className="text-stone-400">This tab was cancelled.</p>
      <button onClick={onDone} className="text-amber-800 hover:underline text-sm">Back to tables</button>
    </div>
  )

  // open → edit + checkout. discount/tip/rate numerics come pre-clamped from the hook.
  const total = Math.max(subtotal - discountNum, 0)

  async function confirmCheckout() {
    if (pay.unresolved) {
      // A pending/committed attempt means paid lines may not be reflected locally yet —
      // closing the bill now would charge them a second time. Resolve first.
      setError(ATTEMPT_EDIT_MSG)
      return
    }
    // Sanitize like the preview: a typo ("abc", "-5") must not store NaN/negative — that
    // would render a $NaN bill and poison sync. Clamp to finite non-negative; omit at zero.
    const discountUsd = Math.max(Number(discount) || 0, 0)
    const tipUsd      = Math.max(Number(tip) || 0, 0)
    // Today (or an untouched date) → leave occurredAt unset (server stamps now() on sync); only
    // an explicitly-picked past day → midday. Guards against a pane left open across midnight.
    const occurredAt = (!dateTouched || saleDate === businessDate) ? undefined : calendar.middayUtcIso(saleDate)
    // A tab that cannot sync must not be allowed to CLOSE — checkoutLocal makes the bill
    // read-only, so anything the drain would refuse afterwards wedges a sale that can never
    // post. The check IS the sync schema, dry-run on the exact tab this checkout would
    // produce, occurredAt and raw rate included: a bad line, an over-ceiling tip, a blank
    // or fat-fingered rate — any bound the schema ever gains — is refused here with the fix
    // one tap away. There is deliberately NO imperative rate pre-check any more: the copy
    // was load-bearing only because the translator once mislabelled a missing rate, and a
    // hand copy of a schema rule is exactly what invariants §1 forbids.
    const problem = tabValidity({
      ...tab, status: 'closed',
      checkout: {
        currency, usdLbpRate: currency === 'lbp' ? rateNum : undefined,
        discountUsd: discountUsd || undefined, tipUsd: tipUsd || undefined,
        occurredAt,
        saleId: crypto.randomUUID(),   // dry-run id; checkoutLocal mints the real one
      },
    }, 'entry')
    if (problem) { setError(problem); return }
    const closed = await checkoutLocal(tab.id, {
      currency,
      usdLbpRate: currency === 'lbp' ? rateNum : undefined,
      discountUsd: discountUsd || undefined,
      tipUsd:      tipUsd || undefined,
      occurredAt,
    })
    // The same-window pay.unresolved check above is UX; THIS is the truth — the store sees
    // an attempt written by any window, where React state cannot.
    if (closed === 'attempt-unresolved') {
      setError(ATTEMPT_EDIT_MSG)
    }
  }

  // ── Split: move selected items to another tab (offline), or pay them now (online) ──
  // Selection, totals, count: all the hook's (derived through selectedLinesOf, so every
  // reader agrees with what would actually move or be charged).
  const { splitSubtotal, splitTotal, splitCount } = pay
  const otherOpenTabs = openTabs.filter(t => t.id !== tab.id && t.status === 'open')
  const splitMoves = () => pay.selectedLines.map(l => ({ itemId: l.itemId, qty: l.qty }))
  // Both transitions reset the shared money fields (a split's comp/tip must not pre-load
  // the next checkout, nor vice versa) — the rule lives in the hook's resetSplit.
  const exitSplit = () => { setSplitMode(false); pay.resetSplit() }

  // What travels must survive on ARRIVAL: moving a sync-refused line onto a healthy tab
  // takes that tab's whole sync down with it (block-don't-drop refuses the destination).
  // Screened with the same schema-derived check as everything else.
  const movingProblem = (moves: { itemId: string }[]) =>
    tabValidity({ ...tab, status: 'open', checkout: null,
      items: tab.items.filter(i => moves.some(m => m.itemId === i.id)) }, 'entry')

  async function moveTo(targetId: string) {
    if (pay.busy) return
    const moves = splitMoves()
    if (moves.length === 0) { setError('Pick at least one item to move.'); return }
    const p = movingProblem(moves)
    if (p) { setError(p); return }
    pay.setBusy(true)
    try {
      const r = await moveItems(tab.id, targetId, moves)
      if (!r.ok) { setError(r.error); return }   // e.g. target checked out in another window
      exitSplit(); onDone()   // back to the board so both tabs are visible
    } finally { pay.setBusy(false) }
  }
  async function moveToNewTab() {
    if (pay.busy) return
    const moves = splitMoves()
    if (moves.length === 0) { setError('Pick at least one item to move.'); return }
    const p = movingProblem(moves)
    if (p) { setError(p); return }
    pay.setBusy(true)
    let newId: string | null = null
    try {
      newId = await openTab(`${tab.label} 2`.slice(0, TAB_LABEL_MAX))
      const r = await moveItems(tab.id, newId, moves)
      if (!r.ok) {
        // Don't strand the destination: it was opened seconds ago for this move and holds
        // nothing, but left behind it sits on the board (and syncs to the server) as a
        // ghost. Void it — the error message is about the MOVE.
        await cancelTab(newId).catch(() => {})
        setError(r.error)
        return
      }
      exitSplit(); onDone()
    } catch (e) {
      // A THROW (aborted transaction, quota) must compensate too, or each retry strands
      // another "<label> 2" locally and on the server. guard() shows the message. And the
      // open itself now sits INSIDE the try: when it was between setBusy and the try, its
      // rejection skipped the finally and latched busy forever — a dead pane.
      if (newId) await cancelTab(newId).catch(() => {})
      throw e
    } finally { pay.setBusy(false) }
  }
  async function paySelected() {
    if (pay.busy) return
    // Validation (offline included — the flow owns ambiguity's birth rule), the POST, the
    // local mirror, the busy span and the idempotency key all live in the hook's
    // runPayFlow — this surface only decides what happens AFTER.
    const out = await pay.paySelected()
    // Every paid-* outcome is money taken: exit the split and refresh. deferred (mirror
    // replays via the drain) and elsewhere (row closed in another window) already told the
    // cashier what happened through onError.
    if (out.startsWith('paid')) {
      exitSplit()
      if (out === 'paid-closed') onDone()   // fully paid → tab closed; back to the board
      router.refresh()   // re-hydrate: the paid items reconcile off the local tab
    }
  }

  /** Settle an ambiguous attempt via the read-only probe — never re-charges. */
  async function handleResolve() {
    const out = await pay.resolveUnresolved()
    if (out === 'was-taken' || out === 'was-taken-deferred') {
      setError('')
      exitSplit()
      router.refresh()
    } else if (out === 'not-taken') {
      setError('That payment was never taken — you can pay again.')
    }
  }

  return (
    <>
      {editingName ? (
        <div className="flex items-center gap-2 mb-3">
          <input
            autoFocus value={nameDraft} onChange={e => setNameDraft(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') void saveName(); if (e.key === 'Escape') setEditingName(false) }}
            maxLength={TAB_LABEL_MAX} className={`${fieldCls} flex-1 text-lg font-semibold`}
          />
          <button onClick={() => void saveName()} disabled={!nameDraft.trim()} className="rounded-lg bg-amber-800 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50">Save</button>
          <button onClick={() => setEditingName(false)} className="text-sm text-stone-500">Cancel</button>
        </div>
      ) : (
        <button onClick={() => { setNameDraft(tab.label); setEditingName(true) }} className="group inline-flex items-center gap-2 mb-3" aria-label="Rename tab">
          <h1 className="text-xl font-semibold">{tab.label}</h1>
          <Pencil size={14} className="text-stone-400 group-hover:text-stone-600" />
        </button>
      )}

      <div className="rounded-2xl border border-stone-200 bg-white p-3 mb-4">
        {tab.items.length === 0 ? (
          <p className="text-stone-400 text-sm py-3 text-center">No items yet — tap the menu below.</p>
        ) : (
          /* Zebra striping, not gaps: on a long tab the eye has to track a name on the
             left to a qty and a price on the right, and an unbroken tinted band does
             that far better than floating rows. Structural only — it carries no
             meaning, so it stays quieter than the amber/neutral serving states. */
          <ul className="overflow-hidden rounded-lg">
            {tab.items.map((it: LocalTabItem, idx: number) => {
              const done = isServed(it)   // domain rule: guards a poisoned qty on BOTH sides
              const stepBtn = `flex h-6 w-6 items-center justify-center rounded-full disabled:opacity-30 ${
                done ? 'text-stone-600 active:bg-stone-200' : 'text-amber-900 active:bg-amber-200'}`
              return (
              <li
                key={it.id}
                className={`flex items-center gap-2 px-2 py-2 ${idx % 2 === 0 ? 'bg-stone-50' : 'bg-white'}`}
              >
                <div className="flex-1 min-w-0">
                  <p className={`text-sm font-medium truncate ${done ? 'text-stone-400' : 'text-stone-800'}`}>{it.name}</p>
                  {/* Served control shares the subtitle row rather than adding one: these
                      rows are already dense, and an extra line per item would push a
                      four-item tab off a phone screen. */}
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    <span className="text-xs text-stone-400 tabular-nums">{it.unitPrice != null ? `${formatUSD(it.unitPrice)} each` : 'no price'}</span>
                    {/* Amber = still to serve; neutral = done. Emerald is deliberately NOT
                        used: in this file it already means money settled (Confirm & close,
                        Pay, the Paid chip), so serving must not borrow it. amber-800 stays
                        reserved for Checkout. */}
                    {done && !adjusting[it.id] ? (
                      <button
                        onClick={() => setAdjusting(a => ({ ...a, [it.id]: true }))}
                        className="inline-flex h-7 items-center gap-1 rounded-full border border-stone-200 bg-stone-100 px-2.5 text-xs font-medium text-stone-500 active:bg-stone-200"
                        aria-label={`${it.name}: all ${num(it.qty)} served — tap to adjust`}
                      >
                        <Check size={14} /> Served
                      </button>
                    ) : (
                      /* The revealed stepper follows the LINE's state, not which branch
                         drew it: a pinned-open 7/7 is finished, so it must not sit there
                         in amber claiming to be outstanding. */
                      <span className={`inline-flex h-7 items-center rounded-full border px-0.5 ${
                        done ? 'border-stone-200 bg-stone-100' : 'border-amber-300 bg-amber-50'}`}>
                        <button
                          onClick={() => guardEdit(stepDeliveredQty(tab.id, it.id, -1).then(r => r.refusal))}
                          disabled={servedOf(it) <= 0}
                          className={stepBtn}
                          aria-label={`One fewer ${it.name} served`}
                        ><Minus size={14} /></button>
                        {done ? (
                          <button
                            onClick={() => setAdjusting(a => ({ ...a, [it.id]: false }))}
                            className="px-1.5 text-xs font-semibold tabular-nums text-stone-600"
                            aria-label={`${it.name}: done adjusting`}
                          >
                            {servedOf(it)}/{num(it.qty)} served
                          </button>
                        ) : (
                          <span className="px-1.5 text-xs font-semibold tabular-nums text-amber-900">
                            {servedOf(it)}/{num(it.qty)} served
                          </span>
                        )}
                        <button
                          // Branch on what the store actually wrote, not the rendered
                          // count: under fast taps the render lags, so the local value
                          // would collapse early or never.
                          onClick={() => guardEdit(stepDeliveredQty(tab.id, it.id, +1).then(r => {
                            if (r.step?.done) setAdjusting(a => ({ ...a, [it.id]: false }))
                            return r.refusal
                          }))}
                          disabled={done}
                          className={stepBtn}
                          aria-label={`One more ${it.name} served`}
                        ><Plus size={14} /></button>
                      </span>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {/* Deltas, not `it.qty ± 1`: the rendered count lags the store, so fast
                      taps on an absolute value collided and were silently dropped. */}
                  <button onClick={() => guardEdit(stepQty(tab.id, it.id, -1))} className="w-7 h-7 rounded-full border border-stone-200 flex items-center justify-center"><Minus size={14} /></button>
                  <span className="w-6 text-center text-sm tabular-nums">{num(it.qty)}</span>
                  <button onClick={() => guardEdit(stepQty(tab.id, it.id, +1))} className="w-7 h-7 rounded-full border border-stone-200 flex items-center justify-center"><Plus size={14} /></button>
                </div>
                <span className="w-16 text-right text-sm tabular-nums text-stone-800">{it.unitPrice != null ? formatUSD(lineTotalOf(it)) : '—'}</span>
                <button onClick={() => guardEdit(removeItem(tab.id, it.id))} className="w-7 h-7 text-stone-400 flex items-center justify-center" aria-label="Void line"><Trash2 size={15} /></button>
              </li>
            )})}
          </ul>
        )}
        {/* A band, not a muted footnote: this is the prompt that stops a plate being
            forgotten, so it should read as loudly as the number it reports. The button is
            outlined-on-amber rather than filled — a filled green one would read as a
            payment action, which is what emerald means everywhere else here. */}
        {waiting > 0 && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2">
            <span className="text-sm font-semibold tabular-nums text-amber-900">
              {waiting} still to serve
            </span>
            <button
              onClick={() => guardEdit(markAllDelivered(tab.id).then(r => {
                if (!r) setAdjusting({})
                return r
              }))}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400 bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 active:bg-amber-100"
            >
              <Check size={14} /> Mark all served
            </button>
          </div>
        )}
        <div className="mt-3 flex items-center justify-between border-t border-stone-100 pt-2">
          <span className="text-sm text-stone-500">Running total</span>
          <span className="text-lg font-semibold text-stone-900 tabular-nums">{formatUSD(subtotal)}</span>
        </div>
      </div>

      {error && <p className="text-sm text-red-600 mb-3">{error}</p>}

      {checkout ? (
        <div className="rounded-2xl border border-amber-200 bg-amber-50/40 p-3 mb-4 space-y-3">
          <p className="text-sm font-medium text-stone-700">Checkout · {tab.label}</p>
          {/* Warn, never block: the app must not stand between a customer and paying.
              An unmarked line is far more often a missed tap than a missed plate. */}
          {waiting > 0 && (
            <p className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900">
              {waiting} item{waiting === 1 ? '' : 's'} still to serve — worth a glance at the table before you close.
            </p>
          )}
          <div className="flex items-center gap-2">
            <PaymentFields currency={currency} setCurrency={setCurrency} rate={rate} setRate={setRate}
              discount={discount} setDiscount={setDiscount} tip={tip} setTip={setTip} disabled={splitBusy} />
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
              {tipNum > 0 && <span className="text-sm text-stone-500"> +tip {formatUSD(tipNum)} = <span className="font-medium text-stone-700 tabular-nums">{formatUSD(total + tipNum)}</span></span>}
              <LbpDue currency={currency} rate={rateNum} total={total} tip={tipNum} />
            </div>
            <div className="flex items-center gap-2">
              <button onClick={() => setCheckout(false)} className="text-sm text-stone-500">Back</button>
              <button onClick={() => guard(confirmCheckout())} disabled={tab.items.length === 0 || !isPayable(total)} className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-medium text-white disabled:bg-stone-300">Confirm &amp; close</button>
            </div>
          </div>
        </div>
      ) : splitMode ? (
        <div className="rounded-2xl border border-amber-200 bg-amber-50/40 p-3 mb-4 space-y-3">
          <p className="text-sm font-medium text-stone-700">Split · pick items, then move them to a tab or pay them</p>
          <ul className="space-y-1.5">
            {tab.items.map((it: LocalTabItem) => {
              // The hook's clamped view, so the row shows what would actually move or be
              // charged even when the line's qty dropped after selection ("3/1" lied).
              const n = pay.selShown(it.id)
              return (
                <li key={it.id} className="flex items-center gap-2 text-sm">
                  <span className="flex-1 min-w-0 truncate text-stone-700">{it.name}<span className="text-stone-400"> · {it.unitPrice != null ? `${formatUSD(it.unitPrice)} ea` : 'no price'}</span></span>
                  <div className="flex items-center gap-1 shrink-0">
                    <button onClick={() => pay.bump(it, -1)} disabled={splitBusy || n === 0} className="w-7 h-7 rounded-full border border-stone-200 flex items-center justify-center disabled:opacity-40"><Minus size={14} /></button>
                    <span className={`w-12 text-center tabular-nums ${n > 0 ? 'font-semibold text-amber-800' : 'text-stone-400'}`}>{n}/{num(it.qty)}</span>
                    <button onClick={() => pay.bump(it, +1)} disabled={splitBusy || n >= num(it.qty)} className="w-7 h-7 rounded-full border border-stone-200 flex items-center justify-center disabled:opacity-40"><Plus size={14} /></button>
                  </div>
                </li>
              )
            })}
          </ul>
          <p className="text-sm text-stone-600">Selected: <span className="font-semibold text-stone-900 tabular-nums">{formatUSD(splitSubtotal)}</span> · {splitCount} {splitCount === 1 ? 'item' : 'items'}</p>

          {pay.unresolved ? (
            /* An unresolved attempt outranks every split action: its outcome decides what
               is still owed, so moving or re-paying before the probe settles it can only
               contradict money the server may already hold. */
            <div className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 space-y-2 border-t">
              <p className="text-sm font-medium text-amber-900">
                A payment on this table didn&apos;t get an answer — it may have been taken.
              </p>
              <button onClick={() => void handleResolve()} disabled={splitBusy || !online}
                className="rounded-lg bg-amber-800 px-3 py-1.5 text-sm font-medium text-white disabled:bg-stone-300">
                {splitBusy ? 'Checking…' : 'Resolve'}
              </button>
              {!online && <p className="text-xs text-stone-500">Resolving needs a connection.</p>}
            </div>
          ) : (<>
          <div className="flex flex-wrap items-center gap-2 border-t border-amber-100 pt-2">
            <span className="text-xs text-stone-500">Move to</span>
            <button onClick={() => guard(moveToNewTab())} disabled={splitBusy || splitCount === 0} className="rounded-lg border border-amber-700 px-3 py-1.5 text-sm font-medium text-amber-800 disabled:opacity-40">+ New tab</button>
            {otherOpenTabs.map(t => (
              <button key={t.id} onClick={() => guard(moveTo(t.id))} disabled={splitBusy || splitCount === 0} className="rounded-lg border border-stone-300 px-3 py-1.5 text-sm text-stone-700 disabled:opacity-40 truncate max-w-[10rem]">→ {t.label}</button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t border-amber-100 pt-2">
            <span className="text-xs text-stone-500">Or pay now</span>
            <PaymentFields dense currency={currency} setCurrency={setCurrency} rate={rate} setRate={setRate}
              discount={discount} setDiscount={setDiscount} tip={tip} setTip={setTip} disabled={splitBusy} />
            {/* Subtotal-with-tip, matching TabDetail: the button must say what will be charged. */}
            <button onClick={() => guard(paySelected())} disabled={splitBusy || splitCount === 0 || !isPayable(splitTotal) || !online} className="rounded-lg bg-emerald-700 px-3 py-1.5 text-sm font-medium text-white disabled:bg-stone-300">Pay {formatUSD(splitTotal + tipNum)}</button>
            <LbpDue currency={currency} rate={rateNum} total={splitTotal} tip={tipNum} />
          </div>
          {!online && <p className="text-xs text-stone-400">Pay-some needs a connection — offline, move items to a new tab and check it out.</p>}
          </>)}

          <button onClick={exitSplit} className="text-sm text-stone-500">Cancel split</button>
        </div>
      ) : (
        <div className="flex items-center gap-3 mb-4">
          <button onClick={() => setCheckout(true)} disabled={tab.items.length === 0} className="rounded-lg bg-amber-800 px-4 py-2 text-sm font-medium text-white disabled:bg-stone-300">Checkout</button>
          <button onClick={() => { setSplitMode(true); pay.resetSplit(); setError('') }} disabled={tab.items.length === 0} className="rounded-lg border border-amber-700 px-4 py-2 text-sm font-medium text-amber-800 disabled:opacity-40">Split</button>
          {confirmCancel ? (
            <span className="flex items-center gap-2 text-sm">
              <span className="text-stone-500">Cancel this tab? Items are discarded — no sale.</span>
              <button onClick={() => guard(cancelTab(tab.id).then(r => {
                // The STORE may refuse (an unresolved payment owns this row, possibly from
                // another window) — going back to the board on a decline would look like a
                // successful cancel.
                if (r === 'done') onDone()
                else if (r === 'attempt-unresolved') setError(ATTEMPT_EDIT_MSG)
              }))} className="rounded-lg bg-red-600 px-3 py-1.5 text-white">Yes, cancel</button>
              <button onClick={() => setConfirmCancel(false)} className="text-stone-500">Keep</button>
            </span>
          ) : (
            <button onClick={() => setConfirmCancel(true)} className="text-sm text-red-600 hover:underline">Cancel tab</button>
          )}
        </div>
      )}

      {!splitMode && <CustomItemForm onAdd={(name, price) => guardEdit(addCustomItem(tab.id, name, price))} />}
      {!splitMode && <MenuPicker products={products} sections={sections} onAdd={p => guardEdit(addOrIncrement(tab.id, p))} />}
    </>
  )
}

/** Add an ad-hoc line that isn't on the menu — a name + a price, on the spot. */
function CustomItemForm({ onAdd }: { onAdd: (name: string, price: number) => void }) {
  const [open, setOpen]   = useState(false)
  const [name, setName]   = useState('')
  const [price, setPrice] = useState('')
  // The upper bound is the round-13 lesson: 9000000 — an LBP amount typed into the USD
  // field — used to pass this check and then couldn't sync. Bad money must be stopped at
  // the keyboard, because everything downstream can only refuse it, never repair it.
  const valid = name.trim() !== '' && price.trim() !== ''
    && Number(price) >= 0 && Number(price) <= TAB_PRICE_MAX
  const add = () => { if (!valid) return; onAdd(name, Number(price)); setName(''); setPrice(''); setOpen(false) }

  if (!open) return (
    <button onClick={() => setOpen(true)} className="mb-3 inline-flex items-center gap-1 text-sm text-amber-800 hover:underline">
      <Plus size={14} /> Custom item
    </button>
  )
  return (
    <div className="mb-3 flex items-center gap-2">
      <input autoFocus value={name} onChange={e => setName(e.target.value)} maxLength={TAB_ITEM_LABEL_MAX} placeholder="Item name" className={`${fieldCls} flex-1`} />
      <input
        value={price} onChange={e => setPrice(e.target.value)} inputMode="decimal" placeholder="Price $"
        onKeyDown={e => { if (e.key === 'Enter') add(); if (e.key === 'Escape') setOpen(false) }}
        className={`${fieldCls} w-24`}
      />
      <button onClick={add} disabled={!valid} className="rounded-lg bg-amber-800 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50">Add</button>
      <button onClick={() => setOpen(false)} className="text-sm text-stone-500">Cancel</button>
    </div>
  )
}

function Row({ label, value }: { label: string; value: string }) {
  return <div className="flex items-center justify-between text-stone-500"><span>{label}</span><span className="tabular-nums">{value}</span></div>
}

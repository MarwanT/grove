'use client'
import { useEffect, useState } from 'react'
import { selectedLinesOf, selectedSubtotalOf } from '@/lib/domain/tabs/totals'
import { runPayFlow, runResolveFlow, type PayDraft, type PayOutcome, type ResolveOutcome } from './payment'
import { api } from '@/lib/api/client'
import {
  applyPaidLines, beginAttempt, markAttemptCommitted, clearAttempt, getLocal, onTabsChange,
} from '@/lib/features/pos/offline/tabsStore'
import { isOnline } from '@/lib/features/pos/offline/net'
import type { PaymentAttempt } from '@/lib/features/pos/offline/types'

/**
 * The one payment-flow state machine, shared by BOTH POS surfaces.
 *
 * Owns the fields, the selection and the in-flight flag, and binds the pure runPayFlow /
 * runResolveFlow to the store's durable PaymentAttempt. There is deliberately NO
 * idempotency-key ref and NO key-reset effect any more: the attempt on the tab row IS the
 * key — durable across reload, visible to every window, and immune to the
 * which-fields-changed heuristic that used to re-mint an id for a charge that had already
 * committed. While `unresolved` is non-null the panels must show the Resolve band instead
 * of the pay controls; `resolveUnresolved` settles it with the read-only probe.
 */
export function usePayment(opts: {
  tabId: string
  items: { id: string; qty: number; unitPrice: number | null; name: string }[]
  onError: (msg: string) => void
}) {
  const [currency, setCurrency] = useState<'usd' | 'lbp'>('usd')
  const [rate, setRate]         = useState('')
  const [discount, setDiscount] = useState('')
  const [tip, setTip]           = useState('')
  const [busy, setBusy]         = useState(false)
  const [sel, setSel]           = useState<Record<string, number>>({})
  const [unresolved, setUnresolved] = useState<PaymentAttempt | null>(null)

  // The attempt lives on the shared IndexedDB row, so this subscription is what makes the
  // lock cross-window and reload-proof: any window's begin/commit/clear notifies, and both
  // surfaces read the same truth. (The bill view's tab prop is server-shaped and cannot
  // carry it.)
  useEffect(() => {
    let alive = true
    const read = async () => {
      try {
        const t = await getLocal(opts.tabId)
        if (alive) setUnresolved(t?.paymentAttempt ?? null)
      } catch { /* an unreadable store must not crash the pane; the guard paths handle it */ }
    }
    void read()
    const off = onTabsChange(() => { void read() })
    return () => { alive = false; off() }
  }, [opts.tabId])

  const rateNum     = Number(rate)
  const discountNum = Math.max(Number(discount) || 0, 0)
  const tipNum      = Math.max(Number(tip) || 0, 0)

  // Everything selection-shaped resolves through selectedLinesOf against the LIVE items —
  // the raw map holds tap-time counts, and every reader (rows, count, total, the lines
  // actually charged) must agree with what would be paid.
  const selectedLines = selectedLinesOf(opts.items, sel)
  const splitSubtotal = selectedSubtotalOf(opts.items, sel)
  const splitTotal    = Math.max(splitSubtotal - discountNum, 0)
  const splitCount    = selectedLines.reduce((n, l) => n + l.qty, 0)
  const selShown      = (id: string) => selectedLines.find(l => l.itemId === id)?.qty ?? 0

  const bump = (item: { id: string; qty: number }, d: number) =>
    setSel(p => {
      const q = Math.max(0, Math.min(Number.isFinite(item.qty) && item.qty > 0 ? item.qty : 0,
        (Number.isFinite(p[item.id] ?? 0) ? (p[item.id] ?? 0) : 0) + d))
      return { ...p, [item.id]: q }
    })

  /** Both split transitions clear the shared money fields — a split payment's comp and tip
   *  must not pre-load the next checkout, nor a checkout's the next split. */
  const resetSplit = () => { setSel({}); setDiscount(''); setTip('') }

  async function paySelected(): Promise<PayOutcome> {
    const draft: PayDraft = { lines: selectedLines.map(l => ({ tabItemId: l.itemId, qty: l.qty })), currency, rate, discount, tip }
    return runPayFlow({
      draft, isOnline, setBusy, onError: opts.onError,
      begin:  async a => { const r = await beginAttempt(opts.tabId, a); return r.ok ? r.attempt : r.reason },
      commit: (saleId, serverClosed) => markAttemptCommitted(opts.tabId, saleId, serverClosed),
      clear:  saleId => clearAttempt(opts.tabId, saleId),
      pay:    body => api.tabs.payItems(opts.tabId, body),
      mirror: (lines, saleId, serverClosed) => applyPaidLines(opts.tabId, lines, saleId, serverClosed),
    })
  }

  async function resolveUnresolved(): Promise<ResolveOutcome | 'nothing'> {
    const attempt = unresolved
    if (!attempt) return 'nothing'
    return runResolveFlow({
      attempt, setBusy, onError: opts.onError,
      probe:  saleId => api.tabs.payProbe(opts.tabId, saleId),
      commit: (saleId, serverClosed) => markAttemptCommitted(opts.tabId, saleId, serverClosed),
      clear:  saleId => clearAttempt(opts.tabId, saleId),
      mirror: (lines, saleId, serverClosed) => applyPaidLines(opts.tabId, lines, saleId, serverClosed),
    })
  }

  return {
    currency, setCurrency, rate, setRate, discount, setDiscount, tip, setTip,
    busy, setBusy, bump, resetSplit, selShown,
    rateNum, discountNum, tipNum, selectedLines, splitSubtotal, splitTotal, splitCount,
    unresolved, paySelected, resolveUnresolved,
  }
}

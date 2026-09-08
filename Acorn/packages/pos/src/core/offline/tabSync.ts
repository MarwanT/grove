// Tab-sync: push dirty local tabs to /api/tabs/sync, oldest-first, single-flight,
// crash-safe. Whole-tab idempotent (latest state wins → no op-ordering). A parallel
// sibling of sync.ts (the sales outbox) — reuses its online detection, classify, and
// backoff; leaves the hardened sales queue untouched.
import { isOnline } from './net'
import { withDrainLock, TAB_SYNC_LOCK } from './lock'
import { getDB } from './db'
import { createDrainEngine } from './drainEngine'
import { classifyStatus } from './sync'
import {
  listBySync, markSyncing, markSyncedIfUnchanged, markSyncFailed, markSyncRetry,
  markClosedElsewhere, resetSyncingOrphans, pruneClosedSynced, retryFailedTabs, pokeTabs,
  applyPaidLines, listAttemptTabs, markAttemptCommitted, clearAttempt, RESOLVE_GRACE_MS,
} from './tabsStore'
import { servedOf, num } from '../tabs/delivery'
import { TAB_LABEL_MAX, TAB_ITEM_LABEL_MAX, TAB_NOTE_MAX, TAB_MAX_LINES } from '../tabs/schema'
import type { LocalTab } from './types'

import type { ZodError, ZodIssue } from 'zod'
import { rateMessage, tipOrDiscountMessage } from './translateMoneyIssue'
import { syncTabSchema } from '../tabs/schema'

/**
 * Validity has ONE source: syncTabSchema, applied to the actual payload.
 *
 * The predecessor (payloadProblem) re-implemented the schema's bounds imperatively, and
 * rounds 9, 11, 12, 13, 14 and 15 EACH found a field the hand-copy missed — the qty floor,
 * then the price, the ceilings, the strings, the checkout block, the rate. That class
 * cannot be closed by adding fields, only by deleting the copy: tabValidity parses the very
 * bytes the drain would send, so a bound added to the schema is enforced here — at the
 * drain, at the checkout keyboard, on the split-move path — automatically and forever.
 * (Validating BEFORE serialisation is also stronger than the server can be: a NaN price is
 * rejected here, where JSON would have delivered it as a schema-passing null.)
 *
 * The zod error is translated to something a cashier can act on; `ctx` picks the phrasing —
 * at the drain the tab is closed and the exit is Reopen, at the keyboard it is still open
 * and the exit is fixing the field in front of them.
 */
type ValidityCtx = 'sync' | 'entry'

function translateIssue(issue: ZodIssue, t: LocalTab, ctx: ValidityCtx): string {
  // Path shapes differ by branch: items carry [items, index, field], the checkout carries
  // [checkout, field] — destructure per branch or the field lands one slot off.
  const [head, idx] = issue.path
  if (head === 'items' && typeof idx === 'number') {
    const field = issue.path[2]
    const name = String(t.items[idx]?.name ?? '').trim().slice(0, 40) || 'unnamed item'
    if (field === 'qty') return `Line "${name}" has an unusable quantity — void it and re-add it.`
    if (field === 'unit_price_usd') return `Line "${name}" has an unusable price — void it and re-add it.`
    if (field === 'product_id' || field === 'id')
      return `Two lines share one product — void "${name}" and set the other line's quantity.`
    return `Line "${name}" can't sync (${String(field)}) — void it and re-add it.`
  }
  if (head === 'checkout') {
    const field = issue.path[1]
    // Object-level refine (LBP with no rate) reports at the checkout itself — same
    // missing-rate sentence as a too_small/NaN rate, via the shared translator.
    if (issue.message.includes('LBP checkout')) return rateMessage(issue, ctx)
    if (field === 'tipUsd' || field === 'discountUsd') return tipOrDiscountMessage(ctx)
    if (field === 'usdLbpRate') return rateMessage(issue, ctx)
    if (issue.message === 'Cannot check out a tab with no items') return 'This bill has no items — reopen the tab.'
    return ctx === 'entry'
      ? `The ${String(field ?? 'checkout')} value can't be saved — check it and try again.`
      : "This bill's checkout can't sync — reopen the tab to fix it."
  }
  // Tab-level and anything unforeseen: honest, pointed fallback.
  return `This table can't sync (${issue.path.join('.') || 'tab'}: ${issue.message}) — fix or void the odd part.`
}

const firstProblem = (err: ZodError, t: LocalTab, ctx: ValidityCtx): string =>
  translateIssue(err.issues[0], t, ctx)

/** Schema-derived validity of the tab as it would actually be sent. Null = sendable. */
export function tabValidity(t: LocalTab, ctx: ValidityCtx = 'sync'): string | null {
  const r = syncTabSchema.safeParse(buildPayload(t))
  return r.success ? null : firstProblem(r.error, t, ctx)
}

/**
 * The drain's view: the payload to send, or the reason not to.
 *
 * A VOID tab gets one extra step: a cancelled tab records no sale, so its lines carry no
 * money meaning — a poisoned line must not be able to wedge a cancellation forever (the
 * failed-void state had no exit at all). The offending item indices come from the schema's
 * own issues, are dropped in one pass, and the remainder is re-validated; open and closed
 * tabs never drop anything (that is the round-13 silent-under-charge, not to be repeated).
 */
export function buildSendable(t: LocalTab): { payload: ReturnType<typeof buildPayload>; problem: string | null } {
  const payload = buildPayload(t)
  const r = syncTabSchema.safeParse(payload)
  if (r.success) return { payload, problem: null }
  if (t.status === 'void') {
    const bad = new Set(r.error.issues.filter(i => i.path[0] === 'items' && typeof i.path[1] === 'number')
      .map(i => i.path[1] as number))
    // Two sheds, both void-only: per-line issues (indices from the schema's own error) and
    // the array-level line cap, whose issue carries NO index and therefore could not be
    // shed — a >cap cancellation wedged at `failed` while invariants §4 claimed the state
    // could not exist. Dropping lines from a VOID tab is safe by definition: it records no
    // sale, so its lines carry no money meaning.
    const kept = payload.items.filter((_, ix) => !bad.has(ix)).slice(0, TAB_MAX_LINES)
    if (kept.length !== payload.items.length) {
      const trimmed = { ...payload, items: kept }
      if (syncTabSchema.safeParse(trimmed).success) return { payload: trimmed, problem: null }
    }
  }
  return { payload, problem: firstProblem(r.error, t, 'sync') }
}

/** Whole-tab payload. Upsert always mirrors state as OPEN (the checkout closes it via
 *  checkoutTab, so the sale exists before tabs.sale_id is set); a cancelled tab syncs
 *  as 'void'. `checkout` present iff the local tab is closed. */
export function buildPayload(t: LocalTab) {
  return {
    tab: {
      id: t.id,
      // Strings REPAIR (truncate) where money BLOCKS (payloadProblem): a shortened label is
      // still the right tab, a changed amount is a wrong charge. Entry caps make new
      // over-length values impossible; this guards legacy rows and the schema's min(1)
      // (an all-whitespace legacy label would 400 — 'Table' keeps the tab syncable).
      label: t.label.trim().slice(0, TAB_LABEL_MAX) || 'Table',
      status: t.status === 'void' ? 'void' : 'open',
      note: t.note != null ? t.note.slice(0, TAB_NOTE_MAX) : t.note,
      opened_at: t.openedAt,
    },
    // Every line goes out — no filtering. The drain refuses the whole tab first when
    // payloadProblem() names a bad money field, so by the time this runs the numbers are
    // known-sendable; dropping lines here is what used to make the recorded sale silently
    // smaller than the local bill.
    items: t.items.map(i => ({
      id: i.id, product_id: i.productId, qty: num(i.qty), unit_price_usd: i.unitPrice,
      // servedOf, not the raw field: a NaN or missing count serializes to null/omitted,
      // sync_tab coalesces it to 0, and the next hydrate pulls that 0 back down — a 5/5
      // line silently becomes 0/5. Send a deliberate 0 rather than lose a real count.
      delivered_qty: servedOf(i),
      // Custom lines carry their name as the label — trimmed and truncated like tab.label,
      // with a placeholder for a blank legacy name (the schema refuses a custom line with
      // no label at all).
      label: i.productId ? null : (String(i.name ?? '').trim().slice(0, TAB_ITEM_LABEL_MAX) || '—'),
    })),
    checkout: t.status === 'closed' && t.checkout
      // The checkout's OWN minted id; `t.saleId` is only the legacy fallback for rows
      // written when the id still lived on the tab. Never prefer the tab field — it holds
      // the last split payment's confirmed sale, and sending that id re-records nothing.
      // The tap instant, not the drain instant: a checkout drained after midnight (or after
      // the close) must land on the business day it was rung on. `closedAt` is stamped by
      // checkoutLocal from the same clock read as the checkout itself.
      ? { ...t.checkout, saleId: t.checkout.saleId ?? t.saleId ?? undefined,
          occurredAt: t.checkout.occurredAt ?? t.closedAt ?? undefined,
          ...(t.checkout.note != null ? { note: t.checkout.note.slice(0, TAB_NOTE_MAX) } : {}) }
      : null,
  }
}

type SendOutcome =
  | { kind: 'ok'; saleId: string | null }
  | { kind: 'closed' }                      // server tab already closed elsewhere — our edit didn't apply
  | { kind: 'retry'; error: string }
  | { kind: 'fail'; error: string }

/**
 * Resolve a sync response whose status says the server tab is CLOSED. The route calls
 * the idempotent checkoutTab even on that path and returns the recorded sale id — so
 * when WE sent a checkout, the server's sale id is the one this device minted at
 * checkoutLocal, AND the tab is untouched since that checkout (updatedAt === closedAt;
 * checkoutLocal stamps both from one clock read, and every later edit bumps updatedAt),
 * the "closed" tab is our own earlier checkout whose HTTP response was lost — a success
 * to mark clean, NOT a "checked out on another device" conflict. The untouched check
 * matters: items added after the checkout (e.g. a stale window moving items onto this
 * tab) were never applied server-side, so marking clean would silently drop them —
 * those cases must keep the conflict notice ("re-ring any items you added").
 */
export function resolveClosedOutcome(t: LocalTab, serverSaleId: string | null): SendOutcome {
  const checkoutSaleId = t.checkout?.saleId ?? t.saleId   // legacy rows kept it on the tab
  const ownCommittedCheckout =
    t.status === 'closed' && t.checkout != null && checkoutSaleId != null && serverSaleId === checkoutSaleId &&
    t.closedAt != null && t.updatedAt === t.closedAt
  // The split-payment twin: a dirty tab our OWN pay_tab_items emptied stays open locally
  // (settleTab records the payment's saleId) when the app dies before the tabClosed answer
  // is applied. Its resend meets the server's 'closed' — recognise the sale id and the
  // empty item list as that payment rather than raising "checked out on another device".
  // Anything still ON the tab keeps the conflict notice: those lines were never applied.
  const ownPaymentEmptied =
    t.status === 'open' && t.items.length === 0 && t.saleId != null && serverSaleId === t.saleId
  return (ownCommittedCheckout || ownPaymentEmptied)
    ? { kind: 'ok', saleId: serverSaleId } : { kind: 'closed' }
}

async function send(t: LocalTab, payload: ReturnType<typeof buildPayload>): Promise<SendOutcome> {
  let res: Response
  try {
    res = await fetch('/api/tabs/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
  } catch (e) {
    return { kind: 'retry', error: e instanceof Error ? e.message : 'Network error' }
  }
  const kind = classifyStatus(res.status, res.redirected)
  if (kind === 'retry') {
    const error = res.status === 401 || res.redirected
      ? 'Signed out — sign in to sync tables.'
      : `Server error (HTTP ${res.status})`
    return { kind: 'retry', error }
  }
  if (kind === 'fail') {
    let msg = `HTTP ${res.status}`
    try { const j = await res.json(); if (j?.error) msg = j.error } catch { /* keep status */ }
    return { kind: 'fail', error: msg }
  }
  let saleId: string | null = null
  let status: string | null = null
  try { const j = await res.json(); saleId = j?.saleId ?? null; status = j?.status ?? null } catch { /* ok w/o body */ }
  // sync_tab short-circuits (returns 'closed') when the server tab was already checked out —
  // it did NOT apply our items. Usually that's another device (conflict), but it is also the
  // shape of OUR OWN committed checkout whose response was lost; resolveClosedOutcome tells
  // them apart by the sale id.
  if (status === 'closed') return resolveClosedOutcome(t, saleId)
  return { kind: 'ok', saleId }
}

/** Drain dirty tabs oldest-first, hosted by the shared engine (single-flight within a
 *  tab) and serialized across browser tabs by Web Locks — so no concurrent drain steals
 *  an in-flight tab. A poisoned tab (4xx) is marked failed + skipped; a retryable one
 *  goes back to dirty and a backoff is scheduled. */
const engine = createDrainEngine({
  runPass: async ({ scheduleRetry }) => {
    // Resolve the DB handle BEFORE taking the cross-window lock. The first getDB() can hang
    // indefinitely on a BLOCKED upgrade (another window holding the previous DB_VERSION —
    // routine right after a deploy), and awaiting it inside the lock is the reconcile's old
    // deadlock relocated: this window's pass never returns and never releases, so the OTHER
    // window — whose handle works fine — gets ifAvailable's null forever and skips every
    // pass. Sync dead in both windows. Out here the stall is confined to the window that is
    // actually blocked (the one showing the "close the other window" banner); once resolved,
    // every store call inside the lock hits the cached promise.
    await getDB()
    await withDrainLock(TAB_SYNC_LOCK, async () => {
      if ((await resetSyncingOrphans()) > 0) pokeTabs()
      // ── The custodian: attempts outrank the queue, on their OWN sweep. ──
      // Deliberately BEFORE the offline bail: the committed-mirror replay is local-only,
      // and gating it on connectivity left an offline device with no exit from the
      // committed cell at all (Resolve needs the probe too) — tables unclosable for the
      // length of an outage. Only the probe branch below needs the network.
      // The replay used to live inside the dirty loop, so a committed attempt on a CLEAN
      // tab — the paid-deferred case, where the mirror threw and nothing else changed —
      // was never replayed at all: "finishes automatically" was fiction. Every attempt tab
      // is visited here, whatever its sync state.
      for (const t of await listAttemptTabs()) {
        const a = t.paymentAttempt
        if (!a) continue
        if (a.state === 'committed') {
          // The charge is server-confirmed; the mirror is local-only and clears the
          // attempt in its own transaction (applyPaidLines settles it on every branch).
          try {
            await applyPaidLines(t.id, a.lines, a.saleId, a.serverClosed === true)
            pokeTabs()
          } catch (e) {
            console.error('[pos] deferred payment mirror failed; will retry next pass', e)
          }
        } else if (t.status !== 'open' && isOnline()) {
          // A PENDING attempt on a closed/void tab is a legacy orphan (the store refuses
          // to create these now): no Resolve band renders for it, so the custodian asks
          // the read-only probe — a question, never a charge, so "boot never auto-charges"
          // holds. Recorded → finish the payment; not recorded and past the grace window
          // (the original POST can commit server-side for a while after a disconnect) →
          // nothing ever happened, clear it. Pending on an OPEN tab stays human-driven.
          try {
            const res = await fetch(`/api/tabs/${t.id}/payments/${a.saleId}`, { cache: 'no-store' })
            if (!res.ok) continue
            const j = await res.json().catch(() => null)
            if (j?.recorded) {
              await markAttemptCommitted(t.id, a.saleId, j.tabClosed === true)
              await applyPaidLines(t.id, a.lines, a.saleId, j.tabClosed === true)
              pokeTabs()
            } else if (j && Date.now() - new Date(a.at).getTime() > RESOLVE_GRACE_MS) {
              await clearAttempt(t.id, a.saleId)
            }
          } catch { /* offline blip — next pass */ }
        }
      }
      if (!isOnline()) return
      for (;;) {
        if (!isOnline()) break
        // NO attempt tab is a sync candidate: pending means the outcome is unknown (only
        // Resolve or the custodian may decide it), and committed means the mirror hasn't
        // landed (the custodian above replays it — a committed attempt appearing mid-pass
        // from another window simply waits one pass). Pushing either re-adds paid lines to
        // the open server tab, and the final checkout charges them again.
        const dirty = (await listBySync('dirty')).filter(x => !x.paymentAttempt)
        if (dirty.length === 0) break
        const t = dirty[0]

        await markSyncing(t.id)
        // Client-side refusal BEFORE the network: a payload the schema would 400 must not
        // be sent, and must not be repaired by dropping money-bearing lines (the round-13
        // silent under-charge). `failed` + a message naming the problem is the honest state
        // — the card or strip shows it, and nothing reaches the ledger until it is fixed.
        const { payload, problem } = buildSendable(t)
        if (problem) {
          console.error('[pos] tab refused sync', { tabId: t.id, problem })
          await markSyncFailed(t.id, t.attempts + 1, problem)
          continue
        }
        const outcome = await send(t, payload)
        if (outcome.kind === 'ok') {
          // Pass the snapshot's updatedAt: only mark clean if the row wasn't edited while
          // this (possibly stale) payload was in flight — else it re-syncs the new content.
          await markSyncedIfUnchanged(t.id, outcome.saleId, t.updatedAt)
          continue
        }
        if (outcome.kind === 'closed') {
          // Server tab closed elsewhere: our edit can't apply. Adopt the server-closed state (leaves
          // the board + failed count — no stuck banner) and stamp the sentinel; the dismissible
          // "checked out elsewhere" notice is derived from that flag (durable across reloads), and
          // only appears when this reconcile actually happened. Not `failed`: that has no exit.
          await markClosedElsewhere(t.id)
          continue
        }
        const attempts = t.attempts + 1
        if (outcome.kind === 'fail') {
          await markSyncFailed(t.id, attempts, outcome.error)
          continue   // skip poisoned, keep draining
        }
        await markSyncRetry(t.id, attempts, outcome.error)
        scheduleRetry(attempts)
        break
      }
    })
  },
  onFirstInit: () => { void pruneClosedSynced().then(n => { if (n > 0) pokeTabs() }).catch(() => {}) },
})

export const drainTabs = engine.drain

/** Flip failed tabs back to dirty and re-drain — the "retry failed tables" action. */
export async function retryFailedTabsAndDrain(): Promise<void> {
  if ((await retryFailedTabs()) > 0) { pokeTabs(); void engine.drain() }
}

export function initTabSync() { engine.init() }

export function stopTabSync() { engine.stop() }

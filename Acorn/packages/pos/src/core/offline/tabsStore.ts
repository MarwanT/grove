// Local-first table tabs over IndexedDB. The UI reads/writes here (works offline,
// instant); `tabSync` pushes dirty tabs to the server. Every mutation is durable
// (awaits tx.done), stamps updatedAt, marks the tab `dirty`, and notifies listeners.
import { getDB } from './db'
import type { LocalTab, LocalCheckout, PaymentAttempt, TabSyncStatus, RefProduct, RefSection } from './types'
import { CLOSED_ELSEWHERE, isCloseConflict, type TabConflict } from './conflicts'
// Defined in the domain because it describes what lib/domain/tabs/service.ts:listOpenTabs
// returns. Not re-exported: this file briefly did so "for the POS callers that already import
// it from here", which the same change made untrue — every caller now imports it directly.
import type { ServerTab } from '../tabs/serverTab'

/**
 * The write boundary for item numbers. Every path that CONSTRUCTS a LocalTabItem from data
 * the store does not already own — a server payload, a catalog row, a form — runs its
 * numbers through here, so the store cannot hold NaN/negative counts or a non-finite price
 * no matter who calls it. Fifteen review rounds each found "the last unguarded reader";
 * the guards belong on the write, and the 50-odd num() read sites become belt, not load-
 * bearing. (qty 0 is representable — a poisoned source collapses to it — and every
 * consumer treats it as "nothing": totals price it at 0, isServed refuses it, tabValidity
 * names it for a fix.)
 */
export function sanitizeItem<T extends { qty: number; deliveredQty?: number; unitPrice: number | null }>(i: T): T {
  const price = i.unitPrice != null ? Number(i.unitPrice) : null
  const qty = num(Number(i.qty))
  return {
    ...i,
    qty,
    // Clamped to qty — the same rule the DB trigger enforces — so a row cannot enter the
    // store already claiming more served than ordered.
    deliveredQty: Math.min(num(Number(i.deliveredQty ?? 0)), qty),
    // Non-finite → null (a priceless line, visible as '—'); negatives pass through like
    // money() lets them — visible and payable-blocking beats silently normalised.
    unitPrice: price != null && Number.isFinite(price) ? price : null,
  }
}

// ── change notification (lets the board re-read from IndexedDB) ───────────────
type Listener = () => void
const listeners = new Set<Listener>()
export function onTabsChange(fn: Listener): () => void {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}
function notify() { listeners.forEach(fn => fn()) }
export function pokeTabs() { notify() }

const nowIso = () => new Date().toISOString()

// Local open+clean tabs seen ABSENT from the server open-set once. A tab is pruned only on a
// SECOND consecutive absence (two-strike), so one stale serverTabs snapshot — a cached RSC
// replayed on back-nav, or a query that raced the tab's own sync insert — can't delete a live
// tab. Module-scoped → survives across hydrates in a session; a page reload just costs one extra
// hydrate before a genuine ghost clears.
const pruneStrikes = new Set<string>()

// ── reference menu (products + sections) ─────────────────────────────────────
export async function seedReference(products: RefProduct[], sections: RefSection[]): Promise<void> {
  const db = await getDB()
  const tx = db.transaction('reference', 'readwrite')
  const at = nowIso()
  await tx.store.put({ key: 'products', value: products, seededAt: at })
  await tx.store.put({ key: 'sections', value: sections, seededAt: at })
  await tx.done
  notify()
}
export async function getReference(): Promise<{ products: RefProduct[]; sections: RefSection[] }> {
  const db = await getDB()
  const [p, s] = await Promise.all([db.get('reference', 'products'), db.get('reference', 'sections')])
  return {
    products: p?.key === 'products' ? p.value : [],
    sections: s?.key === 'sections' ? s.value : [],
  }
}

// ── reads ─────────────────────────────────────────────────────────────────────
export async function listOpenLocal(): Promise<LocalTab[]> {
  const db = await getDB()
  const rows = await db.getAllFromIndex('tabs', 'by_status', 'open')
  return rows.sort((a, b) => a.openedAt.localeCompare(b.openedAt))
}
export async function getLocal(id: string): Promise<LocalTab | undefined> {
  const db = await getDB()
  return db.get('tabs', id)
}
export async function listBySync(sync: TabSyncStatus): Promise<LocalTab[]> {
  const db = await getDB()
  const rows = await db.getAllFromIndex('tabs', 'by_sync', sync)
  return rows.sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))
}
/**
 * Which exit owns a FAILED row — THE predicate (round 23 M6: it lived as three
 * inline copies — here, retryFailedTabs' skip, and the board strip's filter — and
 * §4's "one selector" claim was false the day a copy drifted). Two-valued, not a
 * boolean: every failed row belongs to exactly one exit, and the exhaustiveness is
 * type-checkable. retryable (open + void) belongs to the banner's Retry; stuck
 * (closed) belongs to the board's Needs-attention strip and its Reopen.
 */
export function failedExit(t: Pick<LocalTab, 'status'>): 'stuck' | 'retryable' {
  return t.status === 'closed' ? 'stuck' : 'retryable'
}

/** Counts per exit — a fold of failedExit over the failed index; a banner can never
 *  count rows its own button refuses to act on. */
export async function countFailedByExit(): Promise<{ retryable: number; stuck: number }> {
  const db = await getDB()
  const rows = await db.getAllFromIndex('tabs', 'by_sync', 'failed')
  let retryable = 0, stuck = 0
  for (const t of rows) {
    if (failedExit(t) === 'stuck') stuck++
    else retryable++
  }
  return { retryable, stuck }
}

export async function countBySync(sync: TabSyncStatus): Promise<number> {
  const db = await getDB()
  return db.countFromIndex('tabs', 'by_sync', sync)
}

// The delivery rules live in `lib/domain/tabs/delivery.ts`; every reader imports them from
// there. They used to be re-exported here as a "single POS facade", but the facade was only
// ever half-built — `num` was never part of it, so the board pulled three rules through the
// store and the fourth straight from the domain. A boundary with a hole in it is not one
// anyone can rely on, and features importing domain is the documented rule anyway.
import { num, servedOf, isServed } from '../tabs/delivery'

export type DeliveredStep = { delivered: number; qty: number; done: boolean }

// ── mutations (local-first; each → dirty + notify) ────────────────────────────
/** A user edit the store refused, and why. `null` from an edit mutator means the write
 *  either landed or was a benign no-op decline — never a refusal. */
export type EditRefusal = 'not-open' | 'attempt-unresolved'

/** The one sentence every attempt refusal shows, wherever it surfaces. */
export const ATTEMPT_EDIT_MSG =
  'A payment on this table still needs to be resolved — open Split and tap Resolve.'

/**
 * THE edit gate: may this row take a user edit? Attempt first — an unresolved payment
 * owns the row outright, whatever its status — then open-ness. Every user-edit writer
 * answers through this one function (editOpen for single rows, moveItems for its pair,
 * cancelTab/checkoutLocal for their transitions); a mutator that answers privately is
 * how paid quantities once walked off a locked tab and got charged twice.
 */
function editGate(t: LocalTab): EditRefusal | null {
  if (t.paymentAttempt) return 'attempt-unresolved'
  if (t.status !== 'open') return 'not-open'
  return null
}

/**
 * Raw single-row writer: apply `fn` inside one transaction, then stamp `dirty` with a
 * fresh `updatedAt` and notify. NO gate — the only direct callers are the transitions
 * that legitimately write non-open rows (reopenLocal) or own a richer refusal contract
 * (cancelTab). User edits go through editOpen.
 *
 * `fn` may return **null to decline the write**. Without that escape every tap that
 * changed nothing — a clamped served-step, a qty edit on an id that is no longer there, a
 * rename to the same label — still flipped the tab dirty and queued a whole-tab sync POST.
 * Deciding inside `fn` (rather than by comparing before/after out here) keeps the decision
 * on the row the transaction actually read, which is the same reason the served-step folds
 * a delta instead of writing an absolute read off the render.
 */
async function write(id: string, fn: (t: LocalTab) => LocalTab | null): Promise<void> {
  const db = await getDB()
  const tx = db.transaction('tabs', 'readwrite')
  const cur = await tx.store.get(id)
  let wrote = false
  if (cur) {
    const next = fn(cur)
    if (next) {
      await tx.store.put({ ...next, sync: 'dirty', updatedAt: nowIso() })
      wrote = true
    }
  }
  await tx.done
  if (wrote) notify()
}

/**
 * The guarded write path for user edits: refuses centrally when the row is not open or
 * holds a payment attempt, then behaves exactly like the raw writer. Returns the refusal
 * (for the UI to voice) or null. The gate lives HERE and not in each mutator because
 * notify() is per-window: a second window's React state cannot know about this row's
 * attempt, so the store — the only layer every window's write passes through — is the
 * only place the rule is real.
 */
async function editOpen(
  id: string, fn: (t: LocalTab) => LocalTab | null,
): Promise<EditRefusal | null> {
  const db = await getDB()
  const tx = db.transaction('tabs', 'readwrite')
  const cur = await tx.store.get(id)
  let wrote = false
  let refusal: EditRefusal | null = null
  if (cur) {
    refusal = editGate(cur)
    if (!refusal) {
      const next = fn(cur)
      if (next) {
        await tx.store.put({ ...next, sync: 'dirty', updatedAt: nowIso() })
        wrote = true
      }
    }
  }
  await tx.done
  if (wrote) notify()
  return refusal
}

export async function openTab(label: string, note?: string): Promise<string> {
  const id = crypto.randomUUID()
  const at = nowIso()
  const tab: LocalTab = {
    id, label, status: 'open', note: note ?? null, saleId: null,
    openedAt: at, closedAt: null, items: [], checkout: null,
    sync: 'dirty', attempts: 0, lastError: null, updatedAt: at,
  }
  const db = await getDB()
  const tx = db.transaction('tabs', 'readwrite')
  await tx.store.add(tab)
  await tx.done
  notify()
  return id
}

export async function addOrIncrement(
  id: string, product: { id: string; name: string; retail_price: number | null }, qty = 1,
): Promise<EditRefusal | null> {
  return editOpen(id, t => {
    const ex = t.items.find(i => i.productId === product.id)
    const items = ex
      // num() like every other qty writer: incrementing a poisoned line used to keep it
      // poisoned, and this is the most-used write on the board.
      ? t.items.map(i => i.productId === product.id ? { ...i, qty: num(i.qty) + qty } : i)
      : [...t.items, sanitizeItem({ id: crypto.randomUUID(), productId: product.id, name: product.name, qty, unitPrice: product.retail_price, deliveredQty: 0 })]
    return { ...t, items }
  })
}
export async function renameTab(id: string, label: string): Promise<EditRefusal | null> {
  const l = label.trim()
  if (!l) return null
  return editOpen(id, t => (t.label === l ? null : { ...t, label: l }))
}
/** Add a custom off-menu line (no product): its `name` is the label, price is entered. */
export async function addCustomItem(id: string, name: string, price: number): Promise<EditRefusal | null> {
  const label = name.trim()
  if (!label) return null
  return editOpen(id, t => ({
    ...t,
    items: [...t.items, sanitizeItem({ id: crypto.randomUUID(), productId: null, name: label, qty: 1, unitPrice: price, deliveredQty: 0 })],
  }))
}
/**
 * Pure core of stepQty (unit-tested). A manual qty change CLAMPS deliveredQty rather
 * than subtracting: lowering the ordered qty is a cancellation, and the units already
 * carried out are still carried out. Payment is the opposite case — see drawQty.
 */
export function applyQtyChange(
  items: LocalTab['items'], itemId: string, qty: number,
): LocalTab['items'] {
  // A NaN qty fails `qty <= 0`, so it used to be stored — poisoning the line permanently
  // and taking deliveredQty with it via the clamp below.
  if (!Number.isFinite(qty)) return items
  if (qty <= 0) {
    const next = items.filter(i => i.id !== itemId)
    return next.length === items.length ? items : next
  }
  const idx = items.findIndex(i => i.id === itemId)
  if (idx === -1) return items
  const i = items[idx]
  const deliveredQty = Math.min(servedOf(i), qty)
  // Returning the SAME array when nothing moved is how stepQty knows to decline the write —
  // a tap on a line that is no longer there shouldn't flip the tab dirty.
  //
  // Compare through servedOf, not the raw field: on a row written before delivery tracking
  // existed the field is `undefined`, and `undefined === 0` is false, so a genuinely no-op
  // tap (qty +1 then −1) still wrote, flipped the tab dirty and queued a whole-tab sync for
  // unchanged content. Those rows are now the normal case for an upgraded device — the v3
  // backfill that used to erase them was removed from db.ts because it could brick the
  // store — so this has to hold without them being repaired first.
  // Through num() on BOTH halves: a stored NaN/negative qty differs from any real target
  // either way, so this is behaviour-neutral (the resulting write repairs the row) — but the
  // two halves of one comparison reading the same rule is what stops the next reader assuming
  // a raw qty is trustworthy here.
  if (num(i.qty) === qty && servedOf(i) === deliveredQty) return items
  const next = items.slice()
  next[idx] = { ...i, qty, deliveredQty }
  return next
}

/**
 * Pure core of stepQty: move a line's ORDERED qty by `delta`, folded against the stored row.
 *
 * A delta for the same reason applyDeliveredStep is one. The +/- buttons used to send an
 * absolute `it.qty ± 1` read off the render, and the render lags the IndexedDB write →
 * notify → refresh → setState cycle. Three fast taps on "+" from qty 2 therefore all read 2
 * and all wrote 3, and applyQtyChange's no-op check then made taps 2 and 3 decline
 * entirely — so two taps vanished with not even a queued sync to show for it, on the number
 * that decides what the customer is charged.
 *
 * Delegates to applyQtyChange rather than reimplementing: the qty<=0 delete and the
 * deliveredQty clamp are rules that must not exist in two places.
 */
export function applyQtyStep(
  items: LocalTab['items'], itemId: string, delta: number,
): LocalTab['items'] {
  const i = items.find(x => x.id === itemId)
  if (!i) return items
  return applyQtyChange(items, itemId, num(i.qty) + delta)
}

/** Move a line's ordered qty by `delta`, folded in inside the transaction. */
export async function stepQty(id: string, itemId: string, delta: number): Promise<EditRefusal | null> {
  return editOpen(id, t => {
    const items = applyQtyStep(t.items, itemId, delta)
    return items === t.items ? null : { ...t, items }
  })
}

/**
 * Pure core of stepDeliveredQty (unit-tested), matching how applyQtyChange was split out
 * of updateItem: move a line's served count by `delta`, bounded to [0, qty].
 *
 * A DELTA, not an absolute value read from the render. Taps arrive faster than the
 * IndexedDB write → notify → async refresh → setState cycle, so four quick taps on "+"
 * all saw deliveredQty 0 and each wrote 1: three taps silently lost. `mutate` already
 * reads the row inside the transaction, so folding the delta in there is race-free at no
 * extra cost.
 *
 * `result` carries `done` rather than just the count, because the caller comparing
 * against a `qty` read off the render reintroduces the same staleness by the back door:
 * bump a line 2→3 and immediately tap served-plus, and a caller comparing to a stale `qty`
 * of 2 would collapse a line that is only 2/3. Both come from the STORED row.
 *
 * `changed` lets the caller skip a write that would alter nothing: the +/- buttons are
 * disabled off the rendered count, which lags, so clamped taps do arrive.
 */
export function applyDeliveredStep(
  items: LocalTab['items'], itemId: string, delta: number,
): { items: LocalTab['items']; result: DeliveredStep | null; changed: boolean } {
  const idx = items.findIndex(i => i.id === itemId)
  if (idx === -1) return { items, result: null, changed: false }
  const i = items[idx]
  // num() on BOTH sides, like waitingOf. Guarding only the served count still let a
  // poisoned qty through `Math.min(x, NaN)` → NaN, writing NaN straight back into
  // deliveredQty — re-poisoning the field servedOf exists to keep clean.
  const qty = num(i.qty)
  const delivered = Math.max(0, Math.min(servedOf(i) + delta, qty))
  const result: DeliveredStep = { delivered, qty, done: delivered >= qty }
  if (delivered === servedOf(i)) return { items, result, changed: false }
  const next = items.slice()
  next[idx] = { ...i, deliveredQty: delivered }
  return { items: next, result, changed: true }
}

/** Move a line's served count by `delta`, folded in inside the transaction. The step
 *  payload comes back alongside the refusal channel: a refused tap has no step to act on. */
export async function stepDeliveredQty(
  id: string, itemId: string, delta: number,
): Promise<{ refusal: EditRefusal | null; step: DeliveredStep | null }> {
  let step: DeliveredStep | null = null
  const refusal = await editOpen(id, t => {
    const applied = applyDeliveredStep(t.items, itemId, delta)
    step = applied.result
    // A clamped tap changes nothing; declining the write keeps it from flipping the tab
    // dirty and queueing a whole-tab POST for a value that did not move.
    return applied.changed ? { ...t, items: applied.items } : null
  })
  return { refusal, step }
}

/** Mark every line on the tab fully served — the batch path, for clearing a round at once. */
export async function markAllDelivered(id: string): Promise<EditRefusal | null> {
  // Declines when everything is already served: the button is rendered off a lagging
  // `waiting > 0`, so a double-tap does reach here, and the second one has nothing to say.
  return editOpen(id, t => {
    if (t.items.every(isServed)) return null
    return { ...t, items: t.items.map(i => ({ ...i, deliveredQty: num(i.qty) })) }
  })
}
export async function removeItem(id: string, itemId: string): Promise<EditRefusal | null> {
  return editOpen(id, t => {
    const items = t.items.filter(i => i.id !== itemId)
    return items.length === t.items.length ? null : { ...t, items }
  })
}
/** Result of a status transition the store may refuse. 'not-open' is the silent double-tap
 *  case; 'attempt-unresolved' must be SHOWN — the cashier is trying to close money that a
 *  payment attempt still owns. */
export type CloseResult = 'done' | 'attempt-unresolved' | 'not-open'

export async function cancelTab(id: string): Promise<CloseResult> {
  let result: CloseResult = 'not-open'
  await write(id, t => {
    // The shared gate, not a private check: notify() does not cross windows, so a second
    // window's React state cannot know about this tab's attempt — voiding under one parks
    // the tab in a cell no drain, no Resolve band and no Retry can ever reach. Attempt
    // outranks status (a legacy closed+attempt orphan now reads 'attempt-unresolved',
    // not a silent 'not-open' — the truthful refusal).
    const g = editGate(t)
    if (g) { result = g; return null }
    result = 'done'
    return { ...t, status: 'void', closedAt: nowIso() }
  })
  return result
}
export async function checkoutLocal(id: string, checkout: LocalCheckout): Promise<CloseResult> {
  // closedAt and updatedAt come from ONE clock read: resolveClosedOutcome uses their
  // equality as proof that nothing touched the tab after its checkout (any later edit
  // goes through mutate/moveItems, which bump updatedAt past closedAt).
  const db = await getDB()
  const tx = db.transaction('tabs', 'readwrite')
  const t = await tx.store.get(id)
  let result: CloseResult = 'not-open'
  // Close-once, enforced HERE: a laggy double-tap's second write used to re-mint the
  // checkout's saleId after the first was already draining — the server recorded sale A,
  // the resend carried B, resolveClosedOutcome compared B ≠ A, and the cashier got the
  // false "checked out on another device" banner for their own checkout. The store, not
  // the button, owns idempotence — and the refusal comes from the SHARED gate, so the
  // attempt rule (paid lines may not be mirrored yet; a second window's React guard
  // cannot see this row's attempt) cannot drift from the other writers' copy.
  const gate = t ? editGate(t) : 'not-open'
  if (gate === 'attempt-unresolved') {
    result = 'attempt-unresolved'
  } else if (t && !gate) {
    result = 'done'
    const at = nowIso()
    await tx.store.put({
      // A FRESH id, minted into the checkout that owns it — never `t.saleId ?? …`: the
      // tab-level field holds the last server-confirmed sale (a split payment's), and
      // reusing that id here made record_sale's on-conflict-do-nothing treat the whole
      // checkout as already recorded — tab closed, zero sale lines, zero ledger entries.
      ...t, status: 'closed', closedAt: at, checkout: { ...checkout, saleId: crypto.randomUUID() },
      sync: 'dirty', updatedAt: at,
    })
  }
  await tx.done
  if (result === 'done') notify()
  return result
}

/** Remove up to `qty` of line `itemId` (clamped to what exists); drop the line when
 *  exhausted. The one decrement rule shared by planMove and settleAfterPayment. */
function drawQty(
  items: LocalTab['items'], itemId: string, qty: number,
): { items: LocalTab['items']; item: LocalTabItemRef | null; drawn: number } {
  const it = items.find(i => i.id === itemId)
  if (!it) return { items, item: null, drawn: 0 }
  // num() on both the stored qty and the requested draw: a non-finite either side made `n`
  // NaN, which slipped past `n <= 0` and wrote a NaN qty AND a NaN deliveredQty back onto
  // the line. Guarded, a poisoned line simply draws nothing.
  const have = num(it.qty)
  const n = Math.min(num(qty), have)   // num() floors negatives; Math.max here re-clamped it
  if (n <= 0) return { items, item: it, drawn: 0 }
  return {
    item: it, drawn: n,
    items: have - n <= 0
      ? items.filter(i => i.id !== it.id)
      // Subtract, don't clamp. Paying for 2 of 3 croissants when 2 were served leaves the
      // remaining one NOT served — clamping would mark it delivered, which is precisely
      // the miss this feature exists to catch. Errs toward "not delivered" either way,
      // which costs a redundant check rather than a forgotten item.
      : items.map(i => (i.id === it.id
          ? { ...i, qty: have - n, deliveredQty: Math.max(0, servedOf(i) - n) }
          : i)),
  }
}
type LocalTabItemRef = LocalTab['items'][number]

/**
 * Pure move planner (unit-tested): move `moves` quantities out of `srcItems` into
 * `tgtItems`. A moved PRODUCT line merges into the target's existing line for that
 * product: the server's syncTabSchema rejects duplicate non-null product_id on one
 * tab, so an appended duplicate would 400 and poison the target's sync forever.
 * DELIBERATE (2026-08-06, user decision): the merge keeps the TARGET line's unitPrice
 * (mirror of addOrIncrement) — if the two tabs snapshotted different prices for the
 * product, the moved units adopt the target's price. Custom (product-less) lines
 * always append. Fresh lines get NEW ids so the server's whole-tab reinsert can't
 * PK-collide with the source's soon-to-be-deleted rows. Returns null when nothing
 * effectively moves.
 */
export function planMove(
  srcItems: LocalTab['items'], tgtItems: LocalTab['items'], moves: { itemId: string; qty: number }[],
): { src: LocalTab['items']; tgt: LocalTab['items'] } | null {
  let src = srcItems
  let tgt = tgtItems
  let movedAny = false
  for (const m of moves) {
    const r = drawQty(src, m.itemId, m.qty)
    if (!r.item || r.drawn <= 0) continue
    movedAny = true
    src = r.items
    const it = r.item
    // Served units move WITH the food. drawQty subtracts them from the source (its payment
    // rule), so appending them to the target as 0 destroyed them: moving 2 already-served
    // croissants left the source correct and the target claiming 2 still to serve. Splitting
    // a bill happens AFTER the food arrives, so that was the normal case, and the badge that
    // exists to be trusted was wrong every time it was used. min() because only the units
    // actually drawn can carry served-ness, and no more of it than the line had.
    const servedMoved = Math.min(r.drawn, servedOf(it))
    const existing = it.productId != null ? tgt.find(t => t.productId === it.productId) : undefined
    tgt = existing
      ? tgt.map(t => {
          if (t.id !== existing.id) return t
          // num() on the target qty too. This was the one delivery write still reading a
          // stored qty raw, so merging onto a poisoned line produced NaN qty AND NaN
          // deliveredQty — which buildPayload serialises as null, the sync schema rejects,
          // and the tab parks at `failed` with the moved items stranded. Repair, don't
          // propagate: a non-finite qty counts as 0 here exactly as it does everywhere else.
          const q = num(t.qty) + r.drawn
          return { ...t, qty: q, deliveredQty: Math.min(servedOf(t) + servedMoved, q) }
        })
      // Through sanitizeItem like every other constructor (invariants §2): qty and served
      // are already laundered by drawQty/servedOf, but unitPrice traveled raw — a poisoned
      // source price minted a line on the TARGET tab that its cashier never typed, and the
      // whole target then failed validity with "void it and re-add it".
      : [...tgt, sanitizeItem({ id: crypto.randomUUID(), productId: it.productId, name: it.name, qty: r.drawn, unitPrice: it.unitPrice, deliveredQty: servedMoved })]
  }
  return movedAny ? { src, tgt } : null
}

export type MoveResult = { ok: true } | { ok: false; error: string }

/**
 * Split a tab: move selected item quantities from `sourceId` into `targetId` (both local,
 * offline-safe). Both tabs go dirty and sync on their own via sync_tab. A partial move
 * splits a line (source keeps the remainder). Refuses when either tab is no longer OPEN —
 * moving onto a tab that was checked out in another window would append items the server
 * can never apply (sync_tab short-circuits on a closed tab), silently losing them.
 */
export async function moveItems(
  sourceId: string, targetId: string, moves: { itemId: string; qty: number }[],
): Promise<MoveResult> {
  const db = await getDB()
  const tx = db.transaction('tabs', 'readwrite')
  const src = await tx.store.get(sourceId)
  const tgt = await tx.store.get(targetId)
  let result: MoveResult = { ok: false, error: 'Nothing to move.' }
  // The same gate as every single-row edit, on BOTH rows. A move is the one edit that
  // RELOCATES quantities to another billable tab, so an unresolved attempt on either
  // side is the dangerous case: the mirror settles paid lines on the attempt's own row,
  // and lines that walked to another tab would be billed there a second time.
  const srcGate = src ? editGate(src) : null
  const tgtGate = tgt ? editGate(tgt) : null
  if (!src || !tgt) {
    result = { ok: false, error: 'That table is no longer available.' }
  } else if (srcGate === 'attempt-unresolved' || tgtGate === 'attempt-unresolved') {
    result = { ok: false, error: ATTEMPT_EDIT_MSG }
  } else if (srcGate || tgtGate) {
    result = { ok: false, error: 'That table is no longer open — items stayed put.' }
  } else {
    const plan = planMove(src.items, tgt.items, moves)
    if (plan) {
      const at = nowIso()
      await tx.store.put({ ...src, items: plan.src, sync: 'dirty', updatedAt: at })
      await tx.store.put({ ...tgt, items: plan.tgt, sync: 'dirty', updatedAt: at })
      result = { ok: true }
    }
  }
  await tx.done
  if (result.ok) notify()
  return result
}

/**
 * Pure settle helper (unit-tested): the item set left on a tab after a split payment
 * removed `paid` quantities. Unknown ids are ignored; overpayment clamps; exhausted
 * lines drop.
 */
export function settleAfterPayment(
  items: LocalTab['items'], paid: { itemId: string; qty: number }[],
): LocalTab['items'] {
  let rest = items
  for (const p of paid) rest = drawQty(rest, p.itemId, p.qty).items
  return rest
}

/**
 * Pure core of applyPaidLines (unit-tested): the tab's next state after a successful
 * server split payment removed `paid` quantities.
 *
 * An emptied tab closes when the SERVER says the payment closed it (`serverClosed`, read
 * back by the pay route) or when it is clean (local == server, so empty-local implies the
 * server emptied and closed too). The distinction cannot be guessed from local state alone:
 *  - dirty from a served-tap/rename, all lines paid → server closed with our payment;
 *    leaving the tab open had its next drain POST {status:'open', items:[]} at a closed
 *    server tab, and the cashier got a false "checked out on another device — re-ring any
 *    items you added" for a payment they took themselves (routine, since every served-tap
 *    dirties the tab);
 *  - dirty from an OFFLINE ITEM REMOVAL, remaining lines paid → the server still holds the
 *    removed line and stays open; force-closing here would discard that edit and the next
 *    hydrate would resurrect the tab with a ghost unpaid line.
 * A dirty-emptied tab that stays open records the payment's saleId so that, if the app dies
 * before its drain, the resend's 'closed' answer can still be recognised as our own payment
 * (resolveClosedOutcome) instead of raising the conflict banner. updatedAt is bumped either
 * way so an in-flight stale send re-flags dirty instead of marking clean
 * (markSyncedIfUnchanged's guard).
 */
export function settleTab(
  t: LocalTab, paid: { itemId: string; qty: number }[], saleId: string | null,
  serverClosed = false,
): { next: LocalTab; closed: boolean } {
  const items = settleAfterPayment(t.items, paid)
  if (items.length === 0 && (serverClosed || t.sync === 'clean')) {
    // ACCEPTED LOSS, documented: if the tab was dirty from a cosmetic edit (a rename, a
    // note), that edit dies here — sync_tab short-circuits on a closed server tab in any
    // design, so no drain could ever deliver it; staying dirty would only manufacture the
    // false checked-out-elsewhere conflict. The money (items) is settled server truth.
    const at = nowIso()
    return {
      closed: true,
      next: {
        ...t, items, status: 'closed', closedAt: at, saleId: saleId ?? t.saleId,
        sync: 'clean', attempts: 0, lastError: null, updatedAt: at,
      },
    }
  }
  // The server-confirmed stamp lands ONLY when the payment emptied the tab (the resend-net
  // case resolveClosedOutcome reads). A PARTIAL payment must not touch t.saleId: stamping it
  // there is what let a later checkout reuse a split's sale id — before checkoutLocal
  // stopped reading the field at all, that posted a bill with no sale behind it.
  return {
    closed: false,
    next: { ...t, items, saleId: items.length === 0 ? (saleId ?? t.saleId) : t.saleId, updatedAt: nowIso() },
  }
}

/**
 * Mirror a successful server split payment (pay_tab_items) onto the local tab, so a
 * DIRTY tab's later whole-tab sync can't resurrect the already-paid quantities
 * (double charge). See settleTab for the close/keep-open rules. Returns whether the
 * local tab closed (the UI leaves the pane on true).
 */
export type MirrorOutcome =
  | { applied: true; closed: boolean }
  | { applied: false; reason: 'row-missing' | 'row-closed' | 'already-applied' }

export async function applyPaidLines(
  id: string, paid: { itemId: string; qty: number }[], saleId: string,   // the receipt: never optional
  serverClosed = false,
): Promise<MirrorOutcome> {
  const db = await getDB()
  const tx = db.transaction('tabs', 'readwrite')
  const t = await tx.store.get(id)
  // The skip cases are OUTCOMES, not silence: the old boolean returned {closed:false} both
  // for "mirrored" and for "wrote nothing" (row pruned, or closed by another window's
  // markClosedElsewhere mid-payment), so the flow reported 'paid' with no local record and
  // no message. Server truth is settled either way — the caller decides what to tell the
  // cashier; the reconcile brings local truth.
  let out: MirrorOutcome
  if (!t) {
    out = { applied: false, reason: 'row-missing' }
  } else if (saleId != null && t.mirroredSaleIds?.includes(saleId)) {
    // The at-most-once token is this RECEIPT, deliberately not attempt-absence: a
    // cross-window Resolve can clear an attempt whose slow POST later lands, and that
    // late mirror must still settle (the settle below runs attempt or no attempt).
    // With the receipt, whoever mirrors second — the flow racing the custodian's 15s
    // poll, or a replay after a crash — concludes nothing and draws nothing.
    out = { applied: false, reason: 'already-applied' }
  } else if (t.status !== 'open') {
    out = { applied: false, reason: 'row-closed' }
  } else {
    const settled = settleTab(t, paid, saleId, serverClosed)
    // Mirror + attempt-clear + receipt in ONE transaction: the attempt exists precisely
    // to mark "a payment is not yet reflected locally", so it must vanish in the same
    // write that reflects it — and the receipt must appear in that same write, which is
    // why receipt-present and matching-attempt-present are mutually exclusive states.
    const attempt = t.paymentAttempt?.saleId != null && t.paymentAttempt.saleId === saleId
      ? null : t.paymentAttempt
    // UNBOUNDED for the row's lifetime, derived from the holder's: a receipt may be
    // forgotten only when no caller can still present its saleId, and the only callers
    // are this device's own flows — whose one stalled fetch can outlive ANY count of
    // intervening payments (round 20 executed exactly that against a bound of 8: eight
    // quick splits evicted a receipt whose stalled mirror then settled a second time).
    // The row's death is the one safe forgetting point: every deletion path drops row
    // and receipts together, and a later mirror gets row-missing — no draw. Growth is
    // uuid strings × payments-per-tab, human-bounded; the field never leaves the device
    // (buildPayload whitelists, the sync schema strips unknowns).
    const mirrored = saleId != null
      ? [...(t.mirroredSaleIds ?? []), saleId]
      : t.mirroredSaleIds
    await tx.store.put({ ...settled.next, paymentAttempt: attempt, mirroredSaleIds: mirrored })
    out = { applied: true, closed: settled.closed }
  }
  await tx.done
  if (out.applied) notify()
  else if (t && out.reason !== 'already-applied') {
    // A skipped mirror still clears its attempt (server truth is settled); separate write
    // since the discriminated branch above never reached put. 'already-applied' is exempt:
    // its contract is NO writes, and the write that recorded the receipt already cleared
    // the matching attempt.
    await clearAttempt(id, saleId ?? '')
  }
  return out
}

// ── server → local reconcile (online load). Dirty-wins: never clobber unsynced edits ──
/**
 * Normalise a server timestamp to the same `toISOString()` shape every local writer uses.
 * PostgREST returns `2026-08-27T07:47:09.918+00:00`; `nowIso()` produces `…918Z`. Both
 * spellings end up in the same fields, and `listOpenLocal` orders the board by comparing
 * `openedAt` with `localeCompare` — which ranks a mixed format by punctuation rather than
 * by time. Left as-is when unparseable, so a malformed value degrades rather than throwing
 * on `new Date(NaN).toISOString()`.
 */
const canonicalIso = (iso: string): string => {
  const t = Date.parse(iso)
  return Number.isFinite(t) ? new Date(t).toISOString() : iso
}

/** What a tab looked like locally when a reconcile started. See `reconcileFromServer`. */
export type SyncMark = { updatedAt: string; sync: TabSyncStatus }

/** Snapshot every tab's sync state, to be compared after the fetch returns. */
export async function snapshotSyncMarks(): Promise<Map<string, SyncMark>> {
  const db = await getDB()
  const rows = await db.getAll('tabs')
  return new Map(rows.map(t => [t.id, { updatedAt: t.updatedAt, sync: t.sync }]))
}

/**
 * Reconcile the local tabs against the server's open set, adopting only what is provably
 * safe to adopt.
 *
 * hydrateTabs needs exactly one thing to be true: nothing local changed between the server
 * reading the payload and this applying it. Three rounds of review tried to guarantee that by
 * controlling TIMING — fetch fresh, then hold the drain lock across fetch and apply — and each
 * attempt failed, because more writers leave a tab `clean` than the window accounted for and
 * because holding a cross-window lock across IndexedDB can deadlock on a blocked upgrade.
 *
 * So this checks the assumption instead of engineering around it: a compare-and-swap against
 * `marks`, captured before the fetch. A tab is adopted only if it was `clean` then, is `clean`
 * now, and its `updatedAt` is unchanged. No lock, no clock, nothing to deadlock.
 *
 * Every writer is covered by that one rule, hydrate itself included — an adopt stamps a
 * fresh `updatedAt`, so of two overlapping reconciles the second fails the CAS and skips
 * rather than overwriting the first with a possibly staler payload. The two writers the
 * old lock missed:
 *   - a tab DIRTY when the fetch started is skipped even if the drain synced it mid-flight
 *     (its mark says dirty, and `patchSync` deliberately does not bump `updatedAt`, so a
 *     timestamp check alone would not have seen the transition);
 *   - a tab that `applyPaidLines` rewrote mid-flight fails the `updatedAt` check, because
 *     `settleTab` does bump it.
 *
 * A tab absent from `marks` is new on the server — nothing local to lose, so adopt it.
 * `marks` omitted means "no reconcile in progress": adopt unconditionally, which is what the
 * tests and any non-reconcile caller want.
 */
export async function hydrateTabs(serverTabs: ServerTab[], marks?: Map<string, SyncMark>): Promise<void> {
  const db = await getDB()
  const tx = db.transaction('tabs', 'readwrite')
  const openIds = new Set(serverTabs.map(s => s.id))
  // One read for both loops below. They previously used different means to the same rows —
  // a get() per server tab, then a second full getAll() for the prune — inside one
  // transaction. Hoisting is safe because the prune only ever considers tabs ABSENT from
  // openIds, which are exactly the rows the adopt loop cannot have touched.
  const locals = new Map((await tx.store.getAll()).map(t => [t.id, t]))
  for (const s of serverTabs) {
    const local = locals.get(s.id)
    if (local && local.sync !== 'clean') continue   // local has unsynced edits — keep them
    // NO PULL under a payment attempt. Whether this payload was read before or after the
    // attempt's charge committed is unknowable here, so adopting can bring in rows that
    // already reflect the payment — and the mirror's delta then draws a second time
    // (locally vanishing debt, or the emptied push deleting the server's unpaid line).
    // The freeze keeps the local row PRE-payment by construction: the mirror applies
    // exactly once, and the next reconcile after resolution adopts freely.
    if (local?.paymentAttempt) continue
    // The compare-and-swap, keyed on the SNAPSHOT, not on the row's presence: a tab that
    // was in the snapshot but is gone from the store now was DELETED mid-flight (another
    // window's prune, clearConflict) — a write like any other, and adopting over it would
    // resurrect the ghost that deletion just removed. Only a tab absent from the snapshot
    // AND absent locally is genuinely new on the server.
    if (marks) {
      const mark = marks.get(s.id)
      if (!local) {
        if (mark) continue   // deleted since the snapshot — the deletion wins
      } else if (!mark || mark.sync !== 'clean' || mark.updatedAt !== local.updatedAt) {
        continue
      }
    }
    const tab: LocalTab = {
      id: s.id, label: s.label,
      status: (s.status === 'closed' || s.status === 'void') ? s.status : 'open',
      note: s.note, saleId: s.sale_id,
      openedAt: canonicalIso(s.opened_at), closedAt: s.closed_at,
      items: (s.tab_items ?? []).map(i => sanitizeItem({
        id: i.id, productId: i.product_id, name: i.product?.name ?? i.label ?? '—',
        qty: Number(i.qty), unitPrice: i.unit_price_usd != null ? Number(i.unit_price_usd) : null,
        deliveredQty: Number(i.delivered_qty ?? 0),
      })),
      checkout: null, sync: 'clean', attempts: 0, lastError: null,
      // Local-only truth the payload cannot know: an unresolved payment attempt must
      // survive a reconcile, or the adopt would erase the only record that money may have
      // moved (and unlock the pay panels mid-ambiguity).
      paymentAttempt: local?.paymentAttempt ?? null,
      // The mirror receipts too: an adopted row already reflects its payments in server
      // truth, and the receipt is what stops a LATE mirror (a slow POST resolving after
      // this adopt) from drawing those quantities down a second time.
      mirroredSaleIds: local?.mirroredSaleIds,
      // A FRESH stamp, not the preserved one: adopting is a write, and the compare-and-swap
      // can only see writes that move updatedAt. Preserving the old stamp made hydrate the
      // one writer invisible to a competing reconcile — two overlapping reconciles could
      // then both pass the CAS and apply in either order, letting the staler payload win.
      // With the bump, first-applied wins and the loser skips. Safe for every other reader:
      // the drain orders DIRTY tabs (hydrate touches only clean), resolveClosedOutcome
      // compares stamps on locally-CLOSED tabs (hydrate adopts and prunes only open ones),
      // and markSyncedIfUnchanged guards on `syncing`, which hydrate skips.
      updatedAt: nowIso(),
    }
    await tx.store.put(tab)
  }

  // Prune stale ghosts: a CLEAN (already-synced) local tab shown as OPEN that the server's
  // fresh open-set no longer lists was closed/voided elsewhere — e.g. reopened + re-checked-
  // out from the bill screen (which never touches this local copy). Drop it so it stops
  // haunting the board. Guards:
  //  - only DIRTY-free (`clean`) tabs — never discard unsynced offline edits/new tabs;
  //  - only when genuinely online, so a stale/offline SSR snapshot can't wipe real tabs;
  //  - only on a SECOND consecutive absence (pruneStrikes) so ONE stale snapshot (a cached RSC
  //    on back-nav, or a query that raced this tab's own sync insert) can't delete a live tab —
  //    a real ghost stays absent and clears next hydrate; a just-synced tab reappears and is spared.
  const online = typeof navigator !== 'undefined' && navigator.onLine
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    && !(typeof window !== 'undefined' && (window as any).__posForceOffline)
  if (online) {
    for (const local of locals.values()) {
      // Same compare-and-swap: a tab created or edited since the snapshot cannot be judged
      // absent by a payload that was read before it existed.
      const mark = marks?.get(local.id)
      const unchanged = !marks || (!!mark && mark.sync === 'clean' && mark.updatedAt === local.updatedAt)
      const candidate = local.status === 'open' && local.sync === 'clean'
        && !openIds.has(local.id) && unchanged
        // Never prune a tab holding a payment attempt: deleting the row deletes the only
        // record of a possibly-committed charge and its pending mirror.
        && !local.paymentAttempt
      if (!candidate) { pruneStrikes.delete(local.id); continue }   // present/dirty/closed → reset its strike
      if (pruneStrikes.has(local.id)) { pruneStrikes.delete(local.id); await tx.store.delete(local.id) }
      else pruneStrikes.add(local.id)   // first absence — mark; delete on the next consecutive one
    }
  }

  await tx.done
  notify()
}

/**
 * The whole reconcile: snapshot, fetch, apply — in that order, in one place.
 *
 * Exists so the compare-and-swap cannot be forgotten. Previously the equivalent invariant was
 * a lock acquired by the board's boot effect, which meant a React component was the keeper of
 * a cross-window protocol and any second caller reintroduced the bug with nothing to catch it.
 *
 * `fetchTabs` returns null for "couldn't read the server" (offline, error) — in which case the
 * reconcile is simply skipped and the board runs on IndexedDB, which is what it is for.
 */
export async function reconcileFromServer(
  fetchTabs: () => Promise<ServerTab[] | null>,
): Promise<void> {
  const marks = await snapshotSyncMarks()
  const serverTabs = await fetchTabs()
  if (!serverTabs) return
  await hydrateTabs(serverTabs, marks)
}

/**
 * Reopen a CLOSED, sync-FAILED tab locally so its bill can be fixed — the exit for the
 * block-don't-drop refusal, whose "void it and re-add it" remedy is impossible on a closed
 * tab (the pane renders a read-only bill, and the board's open list never shows it).
 *
 * Safe precisely because of the failed flag: a closed+failed tab's closing payload was
 * refused client-side or rejected by the schema IN FULL — nothing applied, so no server
 * sale exists for its checkout's saleId. (A checkout whose response was merely lost never
 * lands here: its resend takes the resolveClosedOutcome own-checkout path and ends clean.)
 * Discarding the checkout is therefore discarding something the ledger never saw; the next
 * checkout mints a fresh saleId via checkoutLocal.
 */
export async function reopenLocal(id: string): Promise<void> {
  // The RAW writer, deliberately: this transition's whole job is to write a closed row,
  // which the edit gate exists to refuse.
  await write(id, t => {
    if (t.status !== 'closed' || t.sync !== 'failed') return null   // decline anything else
    return { ...t, status: 'open', checkout: null, closedAt: null, saleId: null }
  })
}

// ── payment attempts (durable idempotency — see PaymentAttempt in types.ts) ──
/**
 * All three writers deliberately do NOT bump updatedAt or dirty the tab: an attempt is
 * sync-metadata, like `sync` itself — the compare-and-swap must not read it as a user
 * edit, and the drain must not be triggered by it.
 */
async function patchAttempt(
  id: string, fn: (t: LocalTab) => PaymentAttempt | null | undefined,
): Promise<boolean> {
  const db = await getDB()
  const tx = db.transaction('tabs', 'readwrite')
  const t = await tx.store.get(id)
  let wrote = false
  if (t) {
    const next = fn(t)
    if (next !== undefined) {
      await tx.store.put({ ...t, paymentAttempt: next })
      wrote = true
    }
  }
  await tx.done
  if (wrote) notify()
  return wrote
}

/**
 * Ambiguity's DEATH rule (shared by runResolveFlow and the drain's custodian): a probe's
 * "not recorded" may only clear an attempt OLDER than this. Cloudflare Workers keep
 * executing after a client disconnect, so the original pay POST can still commit AFTER a
 * fast probe reads nothing — clearing early re-arms the fresh-id double charge the
 * attempt exists to prevent. 30s comfortably outlives one Supabase call's server-side
 * lifetime; a "recorded" answer is actionable at any age.
 */
export const RESOLVE_GRACE_MS = 30_000

export type BeginAttemptResult =
  | { ok: true; attempt: PaymentAttempt }
  | { ok: false; reason: 'exists' | 'not-open' | 'gone' }

/** Start an attempt — only on an OPEN tab, and only one at a time. The discriminated
 *  refusals matter: 'exists' means resolve first; 'not-open' means the tab closed under
 *  you; 'gone' means the row left this device — three different sentences for the cashier,
 *  where a bare null once claimed "unresolved payment" for all three. */
export async function beginAttempt(
  id: string, a: Omit<PaymentAttempt, 'state' | 'at'>,
): Promise<BeginAttemptResult> {
  const attempt: PaymentAttempt = { ...a, state: 'pending', at: nowIso() }
  let reason: 'exists' | 'not-open' | 'gone' = 'gone'
  const wrote = await patchAttempt(id, t => {
    if (t.paymentAttempt) { reason = 'exists'; return undefined }
    // Closed/void tabs must never gain an attempt: those cells have no Resolve surface and
    // no drain path — unrepresentable beats recoverable.
    if (t.status !== 'open') { reason = 'not-open'; return undefined }
    return attempt
  })
  return wrote ? { ok: true, attempt } : { ok: false, reason }
}

/** Every tab holding an attempt, for the drain's custodian sweep. A getAll filter — tab
 *  counts are small and the reconcile already getAlls per pass. */
export async function listAttemptTabs(): Promise<LocalTab[]> {
  const db = await getDB()
  return (await db.getAll('tabs')).filter(t => t.paymentAttempt)
}

/** The server confirmed the charge. Recorded BEFORE the mirror runs, so a crash between
 *  the two leaves a committed attempt the drain (or the next boot) can replay. */
export async function markAttemptCommitted(id: string, saleId: string, serverClosed: boolean): Promise<void> {
  await patchAttempt(id, t =>
    t.paymentAttempt?.saleId === saleId ? { ...t.paymentAttempt, state: 'committed', serverClosed } : undefined)
}

/** The attempt is fully resolved (mirror applied, or probed as never-recorded). */
export async function clearAttempt(id: string, saleId: string): Promise<void> {
  await patchAttempt(id, t => (t.paymentAttempt?.saleId === saleId ? null : undefined))
}

// ── sync-state transitions (used by tabSync) ──────────────────────────────────
export async function markSyncing(id: string): Promise<void> {
  await patchSync(id, t => ({ ...t, sync: 'syncing' }))
}
/** Mark clean ONLY if still `syncing` AND unchanged since the snapshot we sent
 *  (updatedAt match). An edit landing mid-sync — even from another browser tab over
 *  the shared IndexedDB, where the `syncing` flag alone can't detect it — bumps
 *  updatedAt, so we re-flag `dirty` to resync the new content rather than marking the
 *  stale send clean (which would silently drop that edit). */
export async function markSyncedIfUnchanged(id: string, saleId: string | null, sentUpdatedAt: string): Promise<void> {
  await patchSync(id, t => {
    if (t.sync !== 'syncing') return t
    // The freeze covers the RESPONSE path too: an attempt born while this send was on the
    // wire means the payload was pre-payment — the updatedAt check cannot see that
    // (attempt writes are deliberately CAS-invisible), and marking the stale send clean
    // let the next reconcile adopt sync_tab's raced whole-set replace, resurrecting the
    // paid lines. A send concluded about a row that has since gained an attempt concludes
    // NOTHING: back to dirty; the drain's filter holds it until resolution, and the first
    // push after the mirror carries the post-payment truth, healing the server.
    if (t.paymentAttempt) return { ...t, sync: 'dirty' }
    if (t.updatedAt !== sentUpdatedAt) return { ...t, sync: 'dirty' }
    return { ...t, sync: 'clean', attempts: 0, lastError: null, saleId: saleId ?? t.saleId }
  })
}
/** Close-conflict resolution: the server tab was already closed elsewhere, so our edit can't apply.
 *  Adopt the server truth — mark it closed + clean (so it leaves the board and the failed count and
 *  is never re-drained) and stamp the CLOSED_ELSEWHERE sentinel so the dismissible notice can be
 *  DERIVED from IndexedDB (durable across reloads). Guarded on `syncing` (like markSyncedIfUnchanged)
 *  so a mid-send edit that re-dirtied the row is left to re-drain instead of being force-closed —
 *  which is also why the sentinel (hence the notice) only appears when the close actually happened. */
export async function markClosedElsewhere(id: string): Promise<void> {
  await patchSync(id, t => {
    if (t.sync !== 'syncing') return t
    // Same response-path freeze as markSyncedIfUnchanged: force-closing a row that gained
    // an attempt mid-send would mint closed+pending — the cell the invariants declare
    // unrepresentable, with no Resolve surface. Conclude nothing; resolution first, and
    // the post-resolution push will meet the server's 'closed' again through the normal
    // path (resolveClosedOutcome) with the attempt gone.
    if (t.paymentAttempt) return { ...t, sync: 'dirty' }
    return { ...t, status: 'closed', closedAt: t.closedAt ?? nowIso(), sync: 'clean', attempts: 0, lastError: CLOSED_ELSEWHERE }
  })
}

/** Unacknowledged close-conflicts, for the dismissible "checked out elsewhere" notice. Read from
 *  IndexedDB so the notice survives a page reload (unlike an in-memory list). */
export async function listCloseConflicts(): Promise<TabConflict[]> {
  const db = await getDB()
  const rows = await db.getAll('tabs')
  return rows.filter(isCloseConflict).map(t => ({ id: t.id, label: t.label }))
}

/** Dismiss a close-conflict — delete the phantom local tab (its state can never re-sync; the server
 *  tab is closed) so the notice clears for good and doesn't reappear on the next load. */
export async function clearConflict(id: string): Promise<void> {
  const db = await getDB()
  const tx = db.transaction('tabs', 'readwrite')
  const t = await tx.store.get(id)
  if (t && isCloseConflict(t)) await tx.store.delete(id)
  await tx.done
  // Notifies UNCONDITIONALLY, unlike patchSync — and deliberately. This is a user tapping
  // "Dismiss", i.e. asking for their view to be refreshed, not a writer announcing a write.
  // notify() does not cross windows, so in a second window whose row another window already
  // deleted there is nothing to delete here; suppressing the notify made Dismiss a dead
  // button, leaving the banner up with no way to clear it.
  notify()
}
export async function markSyncFailed(id: string, attempts: number, lastError: string): Promise<void> {
  // Guard on `syncing` (like markSyncRetry) so a mid-send edit that flipped the row
  // back to `dirty` isn't clobbered to `failed` — the fresh content deserves a retry.
  await patchSync(id, t => t.sync === 'syncing' ? { ...t, sync: 'failed', attempts, lastError } : t)
}
export async function markSyncRetry(id: string, attempts: number, lastError: string): Promise<void> {
  await patchSync(id, t => t.sync === 'syncing' ? { ...t, sync: 'dirty', attempts, lastError } : t)
}
async function patchSync(id: string, fn: (t: LocalTab) => LocalTab): Promise<void> {
  const db = await getDB()
  const tx = db.transaction('tabs', 'readwrite')
  const t = await tx.store.get(id)
  // Every caller returns `t` unchanged when its `syncing` guard fails, so identity means
  // "nothing to do" — the same contract write() uses. Writing and notifying anyway cost an
  // IndexedDB put plus a full board re-read per no-op, which during a drain of N queued tabs
  // is N spurious re-reads on the device least able to afford them.
  const next = t ? fn(t) : undefined
  const wrote = !!next && next !== t
  if (wrote) await tx.store.put(next)   // NB: does NOT bump updatedAt (sync state, not a user edit)
  await tx.done
  if (wrote) notify()
}

// ── housekeeping (mirror outbox.ts) ───────────────────────────────────────────
export async function resetSyncingOrphans(): Promise<number> {
  const db = await getDB()
  const tx = db.transaction('tabs', 'readwrite')
  let n = 0
  for await (const c of tx.store.index('by_sync').iterate('syncing')) {
    await c.update({ ...c.value, sync: 'dirty' }); n++
  }
  await tx.done
  return n
}
export async function retryFailedTabs(): Promise<number> {
  const db = await getDB()
  const tx = db.transaction('tabs', 'readwrite')
  let n = 0
  for await (const c of tx.store.index('by_sync').iterate('failed')) {
    // CLOSED failed bills belong to the Needs-attention strip and its Reopen exit — the
    // unfiltered version flipped them to dirty, which emptied the strip, zeroed the failed
    // count, disqualified reopenLocal (it requires `failed`), and — offline — left an
    // unpostable bill unreachable behind an all-clear board. Open (and void, which can no
    // longer refuse — buildSendable sheds a cancelled tab's unsendable lines) re-queue fine.
    if (failedExit(c.value) === 'stuck') continue
    await c.update({ ...c.value, sync: 'dirty', lastError: null }); n++
  }
  await tx.done
  return n
}
export async function pruneClosedSynced(maxAgeMs = 7 * 24 * 60 * 60 * 1000): Promise<number> {
  const db = await getDB()
  const cutoff = Date.now() - maxAgeMs
  const tx = db.transaction('tabs', 'readwrite')
  let n = 0
  for await (const c of tx.store.iterate()) {
    const t = c.value
    // Keep an un-dismissed close-conflict — it backs a live notice until the baker acknowledges it.
    if (t.sync === 'clean' && (t.status === 'closed' || t.status === 'void') && !isCloseConflict(t)) {
      const at = Date.parse(t.closedAt ?? t.updatedAt)
      if (Number.isFinite(at) && at < cutoff) { await c.delete(); n++ }
    }
  }
  await tx.done
  return n
}

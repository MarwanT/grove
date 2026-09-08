// Offline POS outbox types. A queued sale stores the verbatim RecordSaleInput
// so replay is a straight re-POST to /api/sales.
import type { RecordSaleInput } from '@/lib/domain/ledger/schema'

export type OutboxStatus = 'pending' | 'syncing' | 'synced' | 'failed'

/**
 * A queued sale. `id` is a client-generated UUID that doubles as the `sales`
 * row PK — the idempotency key that makes replay safe (record_sale's
 * `on conflict (id) do nothing`). `seq` is the IndexedDB auto-increment PK
 * (monotonic on-device insert order); absent until the row is written, hence
 * optional. `payload` is re-sent to /api/sales verbatim on every drain.
 */
export type OutboxRow = {
  seq?: number
  id: string
  status: OutboxStatus
  attempts: number
  last_error: string | null
  enqueued_at: string // client ISO8601 — when the sale was rung up
  payload: RecordSaleInput
  /** Display names for payload.lines, captured at enqueue. Metadata only, never sent
   *  (the drain POSTs `payload` verbatim) — the needs-attention strip must name the
   *  offending line, and its headline case is a product deleted AFTER the sale was
   *  queued, whose name no catalog lookup can recover. */
  lineNames?: string[]
}

// ── Local-first table tabs ────────────────────────────────────────────────────
// A tab lives in IndexedDB (source of truth while offline); `sync` tracks whether
// the server mirror is up to date. Items are embedded so a tab is one atomic write
// and the local record == the whole-tab sync payload.

export type TabSyncStatus = 'clean' | 'dirty' | 'syncing' | 'failed'

export type LocalTabItem = {
  id: string           // client uuid
  productId: string | null   // null = custom off-menu line (its `name` is the label)
  name: string
  qty: number
  unitPrice: number | null
  /**
   * How many units of this line have actually reached the table. `deliveredQty >= qty`
   * means served. Lives here rather than server-side because sync_tab replaces the whole
   * item set from this payload — a column the client doesn't send back is wiped.
   *
   * OPTIONAL because rows written before delivery tracking existed really do lack it, and
   * the v3 upgrade deliberately ships no backfill (db.ts — a bad row could brick the whole
   * store mid-versionchange). Declaring it required let a raw read compile clean and go NaN
   * on exactly the rows an upgraded device holds. Read through servedOf(), never directly.
   */
  deliveredQty?: number
}
export type LocalCheckout = {
  /**
   * The sale this checkout MINTS, owned by the checkout itself. Minted by checkoutLocal,
   * resent verbatim on every retry (that is the idempotency key record_sale keys on).
   * Optional only for rows written before 2026-09-01, whose id lived on the tab —
   * buildPayload carries the legacy fallback. Deliberately NOT the tab-level `saleId`:
   * that field means "the last SERVER-CONFIRMED sale" (a split payment's), and one field
   * carrying both meanings is how a checkout once reused a split's id and record_sale's
   * on-conflict-do-nothing silently posted no sale at all.
   */
  saleId?: string
  currency: 'usd' | 'lbp'
  usdLbpRate?: number
  discountUsd?: number
  tipUsd?: number
  occurredAt?: string   // ISO — backdated checkout; absent = sale time defaults to now()
  note?: string
}
/**
 * A payment attempt, durable on the tab row (rows are schemaless — no DB version bump).
 *
 * This is the answer to "did that charge commit?" being unknowable in the moment: the
 * attempt is written BEFORE the POST (pending), marked committed the instant the server
 * confirms, and cleared only after the local mirror lands. The saleId inside it IS the
 * idempotency key — it used to live in a React ref guarded by a which-fields-changed
 * heuristic, which double-charged (a heuristic cannot know what only the server knows) and
 * died on reload. One attempt per tab; while one exists the pay panels lock into a Resolve
 * flow, and the drain refuses to push the tab (a push before the mirror re-adds paid lines
 * server-side — the resurrection double-charge).
 */
export type PaymentAttempt = {
  saleId: string
  lines: { itemId: string; qty: number }[]
  currency: 'usd' | 'lbp'
  usdLbpRate?: number
  discountUsd?: number
  tipUsd?: number
  /** pending = POSTed, outcome unknown. committed = server confirmed, mirror not yet applied. */
  state: 'pending' | 'committed'
  /** What the server said at commit time, for the deferred mirror. */
  serverClosed?: boolean
  at: string
}

export type LocalTab = {
  id: string           // client uuid == tabs PK
  label: string
  status: 'open' | 'closed' | 'void'
  note: string | null
  saleId: string | null   // the last SERVER-CONFIRMED sale (a split payment's); the checkout's own id lives in checkout.saleId
  openedAt: string
  closedAt: string | null
  items: LocalTabItem[]
  checkout: LocalCheckout | null   // captured at local checkout
  /** See PaymentAttempt. Sync-metadata: writes to it never bump updatedAt or dirty the tab. */
  paymentAttempt?: PaymentAttempt | null
  /** Receipt of payment mirrors already applied to this row (newest last, kept for the
   *  row's LIFETIME — never evicted, because one stalled fetch can outlive any bound and
   *  its late mirror must still find the receipt). The mirror's at-most-once token:
   *  attempt-ABSENCE cannot play that role, because a cross-window Resolve can
   *  legitimately clear an attempt whose slow POST later lands — and that late mirror
   *  must still settle. Carried over on reconcile-adopt like paymentAttempt; written
   *  only inside applyPaidLines' own transaction; dies with the row. */
  mirroredSaleIds?: string[]
  sync: TabSyncStatus
  attempts: number
  lastError: string | null
  updatedAt: string    // ISO8601 — drives oldest-first sync + last-write-wins reconcile
}

// Reference menu cached locally so an offline-opened tab still has a menu.
// Structural shapes (avoid a lib→app import for MenuPickerProduct/SectionRef).
export type RefProduct = { id: string; name: string; section_id: string | null; retail_price: number | null }
export type RefSection = { id: string; name: string; sort_order: number }
export type ReferenceBlob =
  | { key: 'products'; value: RefProduct[]; seededAt: string }
  | { key: 'sections'; value: RefSection[]; seededAt: string }

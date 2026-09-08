import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/types'
import { loadCostContext, productUnitCost } from '@/lib/domain/products/cost'
import type { RecordSaleInput, CloseDayInput, AmendDayCloseInput } from './schema'
import type { SaleRevenueSummary, DayClose } from './types'
import type { CashAmounts } from './dayClose'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SB = SupabaseClient<Database> | any

/** Typed error → route maps to an HTTP status by `instanceof` (see authedRoute). */
export class LedgerServiceError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.name   = 'LedgerServiceError'
    this.status = status
  }
}

export type RecordSaleResult = { saleId: string }

/**
 * Record a POS sale atomically (sale + lines + pool decrement + fulfilled_qty +
 * ledger revenue) via the `record_sale` RPC. Per-line COGS is computed here from
 * the product cost model — produced (recipe+overhead+labor), resale (buy price),
 * assembled (recursive BOM) — and frozen onto sale_lines. Idempotent on `id`, so a
 * retry (or the Slice-5 outbox replay) with the same id never double-posts.
 */
export async function recordSale(sb: SB, input: RecordSaleInput): Promise<RecordSaleResult> {
  const ctx = await loadCostContext(sb)
  const lines = input.lines.map(l => ({
    product_id:     l.productId,
    qty:            l.qty,
    unit_price_usd: l.unitPrice,
    unit_cost_usd:  productUnitCost(l.productId, ctx),
  }))

  const subtotal = lines.reduce((s, l) => s + l.qty * l.unit_price_usd, 0)
  const discount = input.discountUsd ?? 0
  // Explicit total (packages) wins; otherwise subtotal − discount, floored at 0.
  const total = input.totalUsd ?? Math.max(subtotal - discount, 0)
  // Menu prices are USD-canonical; keep the original LBP figure for the record.
  const amountOriginal =
    input.currency === 'lbp' && input.usdLbpRate != null ? total * input.usdLbpRate : null

  const p_sale = {
    id:              input.id ?? crypto.randomUUID(),
    occurred_at:     input.occurredAt ?? null,
    currency:        input.currency,
    usd_lbp_rate:    input.usdLbpRate ?? null,
    subtotal_usd:    subtotal,
    discount_usd:    discount,
    total_usd:       total,
    tip_usd:         input.tipUsd ?? 0,
    amount_original: amountOriginal,
    order_id:        input.orderId ?? null,
    note:            input.note ?? null,
  }

  const { data, error } = await sb.rpc('record_sale', { p_sale, p_lines: lines })
  if (error) throw mapRecordSaleError(error)
  return { saleId: data as string }
}

/**
 * The failure partition, server half: a DETERMINISTIC refusal must reach the offline
 * drain as a 4xx (its fail branch poisons the row and keeps draining), and only a
 * genuine transient may be a 5xx (its retry branch breaks the pass and backs off).
 * Flattening everything to 500 — the old one-liner — turned a deleted product's FK
 * violation into an eternal retry at the head of a strictly-FIFO queue: every sale
 * behind it starved, invisibly, until site data was cleared.
 *
 * Keyed on Postgres error CODES (the same pattern create_product/plan_bake use), with
 * P0001 additionally keyed on its MESSAGE — P0001 is the SQLSTATE of ANY `raise
 * exception`, so code alone would silently turn a future guard into a poison.
 * Everything unrecognized stays 500 ON PURPOSE: PGRST202 (post-deploy schema cache),
 * 42501 (rotated key), 40001/40P01 (serialization/deadlock), 57014, 53300, and
 * code-less network shapes are all transients where poisoning a queued sale is data
 * loss and break+backoff is exactly right.
 */
function mapRecordSaleError(error: { message?: string; code?: string }): LedgerServiceError {
  const code = error.code ?? ''
  // Referenced row gone. Walk-in: a product deleted after the sale was queued (the
  // server cannot see device queues, so deleteProduct cannot guard against this).
  // Handover: a concurrently-deleted order. The noun covers both surfaces.
  if (code === '23503') {
    return new LedgerServiceError("Something this sale references no longer exists — it can't be recorded as-is.", 409)
  }
  // Constraint/cast refusals: deterministic for this payload. Neutral wording — a
  // 23514 can also come from a SERVER-computed unit_cost_usd, so "your payload is
  // malformed" would blame the wrong side.
  if (code === '23514' || code === '23502' || code === '22P02' || code === '22007' || code === '22008') {
    return new LedgerServiceError("The server refused this queued sale — it can't be recorded as-is.", 400)
  }
  // record_sale's named verdicts, keyed on code AND message (P0001 is any raise —
  // code alone would poison future guards as 4xx).
  const msg = error.message ?? ''
  if (code === 'P0001' && msg.includes('SALE_SUPERSEDED')) {
    return new LedgerServiceError('This sale was superseded by a reopen — review the bill before recording again.', 409)
  }
  // The handover lifecycle verdicts (round 22 m1 + round 23 M3): a Cancel or a
  // Mark-delivered on another device beats a stale handover — the server refuses;
  // the demand screen shows this and refreshes.
  if (code === 'P0001' && msg.includes('ORDER_CANCELLED')) {
    return new LedgerServiceError('This order was cancelled — reload and review it before handing over.', 409)
  }
  if (code === 'P0001' && msg.includes('ORDER_DELIVERED')) {
    return new LedgerServiceError('This order was already marked delivered — reload and review it.', 409)
  }
  // Defense-in-depth, unreachable today (round 23 m1): a FRESH handover against a
  // deleted order dies at the sales.order_id FK (23503, mapped above) before the
  // raise can run, and a replay returns at the verdict without FK checks. Kept so a
  // future path that reaches the raise gets a truthful 404, not a 500.
  if (code === 'P0001' && msg.includes('ORDER_NOT_FOUND')) {
    return new LedgerServiceError('This order no longer exists.', 404)
  }
  return new LedgerServiceError(msg || 'record_sale failed', 500)
}

/**
 * Rolled-up POS revenue + COGS + margin for a window (`[fromIso, toIso)`), for the
 * stats "Sales (POS)" card. Revenue is Σ sale totals (canonical USD — the same
 * figure posted as sale_revenue ledger entries); COGS is Σ line cost × qty.
 */
export async function salesRevenueAndCogs(
  sb: SB, fromIso?: string, toIso?: string,
): Promise<SaleRevenueSummary> {
  // One SQL aggregate rather than fetching every sale + inlining ids into .in(),
  // so "All time" scales without URL bloat or a silent row-cap truncation.
  const { data, error } = await sb.rpc('sales_revenue_cogs', {
    p_from: fromIso ?? null, p_to: toIso ?? null,
  })
  if (error) throw error
  const row = ((data ?? []) as {
    revenue: number; cogs: number; sale_count: number; item_count: number
  }[])[0]
  const revenue = Number(row?.revenue ?? 0)
  const cogs    = Number(row?.cogs ?? 0)
  return {
    revenue, cogs, margin: revenue - cogs,
    saleCount: Number(row?.sale_count ?? 0),
    itemCount: Number(row?.item_count ?? 0),
  }
}

export type TopProduct = { productId: string | null; name: string; qty: number; revenue: number }

/**
 * Top products by POS revenue in a window — Σ qty × unit_price on sale_lines,
 * grouped by product. A SQL aggregate (top_products_by_revenue) so it doesn't
 * fetch every in-window sale row + inline ids into .in(...) — which would
 * silently truncate at scale and diverge from the revenue rollup on /stats.
 */
export async function topProductsByRevenue(
  sb: SB, fromIso?: string, toIso?: string, limit = 10,
): Promise<TopProduct[]> {
  const { data, error } = await sb.rpc('top_products_by_revenue', {
    p_from: fromIso ?? null, p_to: toIso ?? null, p_limit: limit,
  })
  if (error) throw error
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return ((data ?? []) as any[]).map(r => ({
    productId: r.product_id, name: r.name ?? '—', qty: Number(r.qty), revenue: Number(r.revenue),
  }))
}

export type QuickSaleLine = { qty: number; name: string; unitPrice: number }
export type QuickSaleRow = {
  id: string; occurredAt: string; currency: 'usd' | 'lbp'
  totalUsd: number; discountUsd: number; tipUsd: number; note: string | null
  lines: QuickSaleLine[]
}

/**
 * Completed quick (walk-in counter) sales for the sales-history view — newest first,
 * windowed by `sinceIso`. The list_quick_sales SQL function does the anti-join that
 * excludes table-checkout + order-handover sales and aggregates each sale's lines, so
 * this is one call with no row-cap risk (mirrors salesRevenueAndCogs / topProductsByRevenue).
 */
export async function listQuickSales(sb: SB, sinceIso?: string, limit = 1000): Promise<QuickSaleRow[]> {
  const { data, error } = await sb.rpc('list_quick_sales', { p_since: sinceIso ?? null, p_limit: limit })
  if (error) throw error
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return ((data ?? []) as any[]).map(r => ({
    id: r.id, occurredAt: r.occurred_at, currency: r.currency,
    totalUsd: Number(r.total_usd), discountUsd: Number(r.discount_usd), tipUsd: Number(r.tip_usd),
    note: r.note ?? null,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    lines: ((r.lines ?? []) as any[]).map(l => ({ qty: Number(l.qty), name: l.name, unitPrice: Number(l.unit_price_usd) })),
  }))
}

/** A unified POS-history row: a walk-in quick sale (`tabId`/`tabLabel` null) or a table
 *  checkout / split payment (linked to its tab for the reopen/date/tip bill actions). */
export type PosSaleRow = QuickSaleRow & { tabId: string | null; tabLabel: string | null }

/**
 * Every completed POS sale — walk-in quick sales AND table checkouts (incl. split
 * payments) — for the unified sales history, newest first, windowed by `sinceIso`.
 * `list_pos_sales` drops the tab anti-join and returns each sale's tab name (null =
 * walk-in), so the history is one interleaved, sale-centric list.
 */
export async function listPosSales(sb: SB, sinceIso?: string, limit = 2000): Promise<PosSaleRow[]> {
  const { data, error } = await sb.rpc('list_pos_sales', { p_since: sinceIso ?? null, p_limit: limit })
  if (error) throw error
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return ((data ?? []) as any[]).map(r => ({
    id: r.id, occurredAt: r.occurred_at, tabId: r.tab_id ?? null, tabLabel: r.tab_label ?? null, currency: r.currency,
    totalUsd: Number(r.total_usd), discountUsd: Number(r.discount_usd), tipUsd: Number(r.tip_usd),
    note: r.note ?? null,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    lines: ((r.lines ?? []) as any[]).map(l => ({ qty: Number(l.qty), name: l.name, unitPrice: Number(l.unit_price_usd) })),
  }))
}

// ── Day close ────────────────────────────────────────────────────────────────
// docs/day-close-2026-08-07.md. Expected takings and the variance are computed
// server-side (in `close_day`) and snapshotted onto the row: a close is a
// point-in-time attestation, so a later amendment must not silently rewrite a
// variance that has already been counted and explained.

/** Map a `day_closes` row onto the domain type. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const toDayClose = (r: any): DayClose => ({
  id:           r.id,
  businessDate: r.business_date,
  countedUsd:   Number(r.counted_usd),
  countedLbp:   Number(r.counted_lbp),
  expectedUsd:  Number(r.expected_usd),
  expectedLbp:  Number(r.expected_lbp),
  varianceUsd:  Number(r.variance_usd),
  varianceLbp:  Number(r.variance_lbp),
  usdLbpRate:   r.usd_lbp_rate == null ? null : Number(r.usd_lbp_rate),
  note:         r.note ?? null,
  closedAt:     r.closed_at,
  reviewedAt:   r.reviewed_at ?? null,
  staleAt:      r.stale_at ?? null,
})

/**
 * Expected drawer contents for a business date, in native units per currency.
 * Sale revenue **plus tips** — tips are not revenue, but they are physically in the
 * drawer, so they must be expected there.
 */
export async function dayExpected(sb: SB, businessDate: string): Promise<CashAmounts> {
  const { data, error } = await sb.rpc('day_expected', { p_business_date: businessDate })
  if (error) throw new LedgerServiceError(error.message, 500)
  const row = ((data ?? []) as { expected_usd: number; expected_lbp: number }[])[0]
  return { usd: Number(row?.expected_usd ?? 0), lbp: Number(row?.expected_lbp ?? 0) }
}

/**
 * Close a business day. The RPC refuses while any tab is still open (an open tab is
 * revenue neither collected nor in the drawer, so closing over it guarantees a
 * phantom variance) and posts a `cash_variance` ledger entry so the ledger's cash
 * position tracks physical reality rather than idealised takings.
 */
export async function closeDay(
  sb: SB, input: CloseDayInput, closedBy: string,
): Promise<{ dayCloseId: string }> {
  const { data, error } = await sb.rpc('close_day', {
    p_business_date: input.businessDate,
    p_counted_usd:   input.countedUsd,
    p_counted_lbp:   input.countedLbp,
    p_rate:          input.usdLbpRate ?? null,
    p_note:          input.note ?? null,
    // Required, not optional: API routes now run on a service-role client where
    // `auth.uid()` is null, so the RPC's fallback would record nobody.
    p_closed_by:     closedBy,
  })
  if (error) {
    // Open tabs, a missing rate, and the missing-note constraint are all user-fixable.
    const userFixable = /open tab|rate is required|variance_needs_note|already closed/i.test(error.message)
    throw new LedgerServiceError(
      /variance_needs_note/i.test(error.message)
        ? "The drawer doesn't balance — add a note explaining the difference."
        : error.message,
      userFixable ? 409 : 500,
    )
  }
  return { dayCloseId: data as string }
}

/** Most recent closes, newest first. */
export async function listDayCloses(sb: SB, limit = 30): Promise<DayClose[]> {
  const { data, error } = await sb
    .from('day_closes').select('*').order('business_date', { ascending: false }).limit(limit)
  if (error) throw new LedgerServiceError(error.message, 500)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return ((data ?? []) as any[]).map(toDayClose)
}

/** One close by business date, or null. */
export async function getDayClose(sb: SB, businessDate: string): Promise<DayClose | null> {
  const { data, error } = await sb
    .from('day_closes').select('*').eq('business_date', businessDate).maybeSingle()
  if (error) throw new LedgerServiceError(error.message, 500)
  return data ? toDayClose(data) : null
}

/**
 * Owner sign-off. Enforcement is **only** the route's `role: 'owner'` gate. The
 * `day_closes_update` policy that used to back this up was dropped in RBAC step 5, and
 * this runs on a service-role client which bypasses RLS anyway — so the zero-rows branch
 * below now means "no such row", never "not permitted". Do not read it as a safety net.
 */
export async function reviewDayClose(
  sb: SB, id: string, reviewed: boolean, userId: string,
): Promise<DayClose> {
  const { data, error } = await sb
    .from('day_closes')
    .update({
      reviewed_at: reviewed ? new Date().toISOString() : null,
      reviewed_by: reviewed ? userId : null,
    })
    .eq('id', id).select('*').maybeSingle()
  if (error) throw new LedgerServiceError(error.message, 500)
  if (!data) throw new LedgerServiceError('Only an owner can review a day close.', 403)
  return toDayClose(data)
}

/** One close by id — used to decide whether a cashier may re-count it (today only). */
export async function getDayCloseById(sb: SB, id: string): Promise<DayClose | null> {
  const { data, error } = await sb.from('day_closes').select('*').eq('id', id).maybeSingle()
  if (error) throw new LedgerServiceError(error.message, 500)
  return data ? toDayClose(data) : null
}

/**
 * Re-count an already-closed day. Distinct from `reviewDayClose`: this changes the
 * figures, re-reads expected from the ledger (so a stale close becomes accurate again),
 * clears any prior sign-off, and replaces the posted variance rather than adding to it.
 */
export async function amendDayClose(
  sb: SB, id: string, input: AmendDayCloseInput, amendedBy: string,
): Promise<{ dayCloseId: string }> {
  const { data, error } = await sb.rpc('amend_day_close', {
    p_id:          id,
    p_counted_usd: input.countedUsd,
    p_counted_lbp: input.countedLbp,
    p_rate:        input.usdLbpRate ?? null,
    p_note:        input.note ?? null,
    p_amended_by:  amendedBy,
  })
  if (error) {
    const userFixable = /not found|rate is required|variance_needs_note/i.test(error.message)
    throw new LedgerServiceError(
      /variance_needs_note/i.test(error.message)
        ? "The drawer still doesn't balance — add a note explaining the difference."
        : error.message,
      userFixable ? 409 : 500,
    )
  }
  return { dayCloseId: data as string }
}

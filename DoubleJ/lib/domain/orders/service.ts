import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/types'
import type {
  CreateDemandOrderInput, UpdateDemandOrderInput, PullSubscriptionsInput, MarkMissingInput,
} from './schema'
import type { DemandByProduct } from './types'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SB = SupabaseClient<Database> | any

/** Typed error → route maps to an HTTP status by `instanceof` (see authedRoute). */
export class OrderDemandServiceError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.name   = 'OrderDemandServiceError'
    this.status = status
  }
}

const itemsToRpc = (items: { productId: string; qty: number; unitPrice?: number | null }[]) =>
  items.map(i => ({ product_id: i.productId, qty: i.qty, unit_price_usd: i.unitPrice ?? null }))

/** A duplicate (order_id, product_id) means the caller sent the same product twice —
 *  fold lines first. Surface it as a 409, not a raw 500. */
function orderWriteError(error: { code?: string; message: string }): OrderDemandServiceError {
  return error.code === '23505'
    ? new OrderDemandServiceError('An order can list each product once — combine duplicate lines.', 409)
    : new OrderDemandServiceError(error.message, 500)
}

// ── Create / edit / deliver / cancel / delete ─────────────────────────────────

export async function createDemandOrder(
  sb: SB, input: CreateDemandOrderInput, takenBy?: string | null,
): Promise<{ orderId: string }> {
  const p_order = {
    customer_id:      input.customerId,
    taken_by:         takenBy ?? null,   // authenticated user only — never client-supplied
    needed_by:        input.neededBy ?? null,
    delivery_address: input.deliveryAddress ?? null,
    note:             input.note ?? null,
  }
  const { data, error } = await sb.rpc('create_demand_order', {
    p_order, p_items: itemsToRpc(input.items),
  })
  if (error) throw orderWriteError(error)
  return { orderId: data as string }
}

export async function updateDemandOrder(
  sb: SB, id: string, input: UpdateDemandOrderInput,
): Promise<void> {
  if (input.items !== undefined) {
    const { data, error } = await sb.rpc('replace_order_items', {
      p_order_id: id, p_items: itemsToRpc(input.items),
    })
    if (error) throw orderWriteError(error)
    if ((data as number) > 0) {
      throw new OrderDemandServiceError('This order has fulfilled or missing items — its lines are locked.', 409)
    }
  }

  if (input.delivered !== undefined || input.cancelled !== undefined) {
    // The lifecycle moves through the OWNING layer: the RPC locks the order row (the
    // same first lock record_sale's handover takes, so cancel-vs-handover serializes)
    // and enforces the preconditions one device's render guards cannot see — cancel
    // needs not-delivered, deliver needs not-cancelled, undo-delivery needs nothing
    // fulfilled. Un-cancel is deliberately precondition-free: the healing path.
    const { error } = await sb.rpc('update_order_lifecycle', {
      p_order_id:  id,
      p_delivered: input.delivered ?? null,
      p_cancelled: input.cancelled ?? null,
    })
    if (error) throw mapLifecycleError(error)
  }
}

/** The lifecycle RPC's raises → cashier language. P0001-with-message, like the ledger
 *  service's verdicts — code alone is any `raise exception`. */
function mapLifecycleError(error: { message?: string; code?: string }): OrderDemandServiceError {
  const msg = error.message ?? ''
  if (error.code === 'P0001') {
    if (msg.includes('ORDER_NOT_FOUND'))   return new OrderDemandServiceError('This order no longer exists.', 404)
    if (msg.includes('ORDER_DELIVERED'))   return new OrderDemandServiceError('This order was already delivered — it can no longer be cancelled.', 409)
    if (msg.includes('ORDER_CANCELLED'))   return new OrderDemandServiceError('This order was cancelled on another device — reload and review it.', 409)
    if (msg.includes('ORDER_HANDED_OVER')) return new OrderDemandServiceError('This order was handed over — stock and revenue are recorded, so delivery cannot be undone.', 409)
  }
  return new OrderDemandServiceError(msg || 'Order update failed', 500)
}

/** Hard-delete a demand order (cascades order_items). Refuses any order that's
 *  been handed over (a sale/stock/ledger record already exists — deleting would
 *  strand those; cancel it instead). */
export async function deleteDemandOrder(sb: SB, id: string): Promise<void> {
  // One transaction, not check-then-act: the old two-statement version could let a
  // handover commit between the sales count and the delete, orphaning the sale into
  // POS history as a walk-in (sales.order_id is ON DELETE SET NULL). The RPC locks
  // the order row, re-checks under the lock, and deletes — or raises.
  const { error } = await sb.rpc('delete_demand_order', { p_order_id: id })
  if (error) {
    const msg = error.message ?? ''
    if (error.code === 'P0001' && msg.includes('ORDER_HANDED_OVER')) {
      throw new OrderDemandServiceError('This order has been handed over — its sale is recorded. Cancel it instead of deleting.', 409)
    }
    if (error.code === 'P0001' && msg.includes('ORDER_NOT_FOUND')) {
      throw new OrderDemandServiceError('This order no longer exists.', 404)
    }
    throw new OrderDemandServiceError(msg || 'Delete failed', 500)
  }
}

export async function pullSubscriptionsIntoDemand(
  sb: SB, input: PullSubscriptionsInput, takenBy?: string | null,
): Promise<{ orderCount: number }> {
  const p_orders = input.orders.map(o => ({
    customer_id: o.customerId,
    taken_by:    takenBy ?? null,
    needed_by:   o.neededBy ?? null,
    items:       itemsToRpc(o.items),
  }))
  const { data, error } = await sb.rpc('pull_subscriptions_into_demand', { p_orders })
  if (error) throw orderWriteError(error)
  return { orderCount: (data as number) ?? 0 }
}

/**
 * Mark some of an order's lines "missing" (unfulfilled). The RPC caps each line so
 * fulfilled_qty + missing_qty ≤ qty. No stock movement — the loaf was already sold
 * (recorded at POS) or never made; this only releases the order's claim.
 */
export async function markItemsMissing(
  sb: SB, orderId: string, input: MarkMissingInput,
): Promise<{ marked: number }> {
  return missingWrite(sb, 'mark_order_items_missing', orderId, input)
}

/** The decrement mirror — the exit a write-off never had. Same count contract. */
export async function unmarkItemsMissing(
  sb: SB, orderId: string, input: MarkMissingInput,
): Promise<{ marked: number }> {
  return missingWrite(sb, 'unmark_order_items_missing', orderId, input)
}

/**
 * The shared count contract (round 22 m3): the RPC returns rows MATCHED — every line
 * carries qty > 0 (zod), so a shortfall means an order_item_id no longer belongs to
 * this order (its lines were re-minted by an edit on another device). That is
 * staleness, and it must surface as a refusal — the silent version reported ok:true
 * while the write-off never happened and the bake board kept over-planning.
 * A matched-but-already-accounted line stays a success (idempotent double-taps).
 */
async function missingWrite(
  sb: SB, fn: 'mark_order_items_missing' | 'unmark_order_items_missing',
  orderId: string, input: MarkMissingInput,
): Promise<{ marked: number }> {
  const p_lines = input.lines.map(l => ({ order_item_id: l.orderItemId, qty: l.qty }))
  const { data, error } = await sb.rpc(fn, { p_order_id: orderId, p_lines })
  if (error) throw new OrderDemandServiceError(error.message, 500)
  const marked = (data as number) ?? 0
  if (marked < input.lines.length) {
    throw new OrderDemandServiceError('This order changed on another device — reload and try again.', 409)
  }
  return { marked }
}

// ── Reads ─────────────────────────────────────────────────────────────────────

const ORDER_COLS =
  'id, order_number, customer_id, needed_by, delivery_address, note, ordered_at, delivered_at, cancelled_at, paid'
const ITEM_EMBED =
  'order_items(id, product_id, qty, unit_price_usd, fulfilled_qty, missing_qty, product:products(name, cost_class, retail_price))'

/** Demand orders (those carrying order_items), soonest-due first. The inner join
 *  excludes any legacy per-loaf order shells, which have no order_items. */
export async function listDemandOrders(sb: SB) {
  const { data, error } = await sb
    .from('orders')
    .select(`${ORDER_COLS}, customer:customers(id, name, address), order_items!inner(id, product_id, qty, unit_price_usd, fulfilled_qty, missing_qty, product:products(name, cost_class, retail_price))`)
    .order('needed_by', { ascending: true, nullsFirst: false })
    .order('ordered_at', { ascending: false })
  if (error) throw error
  return data
}

/** One demand order with its lines + each line's product. */
export async function getDemandOrder(sb: SB, id: string) {
  const { data, error } = await sb
    .from('orders')
    .select(`${ORDER_COLS}, customer:customers(id, name, address), ${ITEM_EMBED}`)
    .eq('id', id)
    .maybeSingle()
  if (error) throw error
  return data
}

/** One open order line behind a product's demand — who wants it, how many, by when. */
export type OpenOrderLine = {
  productId:    string
  productName:  string
  orderId:      string
  orderNumber:  number
  customerName: string
  neededBy:     string | null
  open:         number   // qty − fulfilled_qty (Phase 2: − missing_qty)
}

/**
 * Open order lines grouped by product — the orders behind each product's demand,
 * for the "what's needed" panel on the plan-a-bake screen. Produced products only
 * (those are what a bake makes). Each product's lines are sorted soonest-due first.
 */
export async function openOrderLinesByProduct(sb: SB): Promise<Map<string, OpenOrderLine[]>> {
  // SQL aggregate (open_order_lines_by_product): filters to open lines of produced
  // products and pre-sorts by product then soonest-due, so we never fetch every
  // lifetime order_items row (which PostgREST would truncate at max-rows).
  const { data, error } = await sb.rpc('open_order_lines_by_product')
  if (error) throw error
  const m = new Map<string, OpenOrderLine[]>()
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const r of (data ?? []) as any[]) {
    const line: OpenOrderLine = {
      productId:    r.product_id,
      productName:  r.product_name ?? '—',
      orderId:      r.order_id,
      orderNumber:  r.order_number,
      customerName: r.customer_name ?? 'Unknown',
      neededBy:     r.needed_by,
      open:         Number(r.open),
    }
    m.set(r.product_id, [...(m.get(r.product_id) ?? []), line])
  }
  // The RPC already orders by needed_by; re-sort per product so the panel's order
  // never depends on PostgREST preserving a function's inner ORDER BY.
  for (const lines of m.values()) {
    lines.sort((a, b) =>
      a.neededBy === b.neededBy ? 0 : !a.neededBy ? 1 : !b.neededBy ? -1 : a.neededBy < b.neededBy ? -1 : 1)
  }
  return m
}

/** Σ open (qty − fulfilled_qty − missing_qty) per product across non-delivered,
 *  non-cancelled orders — via the open_demand_by_product SQL aggregate, so it scales
 *  without fetching every lifetime order_items row. */
export async function demandByProduct(sb: SB): Promise<DemandByProduct> {
  const { data, error } = await sb.rpc('open_demand_by_product')
  if (error) throw error
  const m: DemandByProduct = new Map()
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const r of (data ?? []) as any[]) {
    m.set(r.product_id, Number(r.open_qty))
  }
  return m
}

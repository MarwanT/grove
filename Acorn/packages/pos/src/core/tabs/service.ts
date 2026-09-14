import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '../types/index'
import type { CostPort } from '../products/costPort'
import type {
  OpenTabInput, UpdateTabInput, AddTabItemInput, UpdateTabItemInput, CheckoutTabInput,
  PayTabItemsInput,
} from './schema'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SB = SupabaseClient<Database> | any

/** Typed error → route maps to an HTTP status by `.status` (see authedRoute / demand routes). */
export class TabServiceError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.name   = 'TabServiceError'
    this.status = status
  }
}

const TAB_COLS = 'id, label, status, note, sale_id, opened_at, closed_at'
// delivered_qty MUST be selected. hydrateTabs reads it as `Number(delivered_qty ?? 0)`,
// so omitting it here would silently reset every clean tab's delivery state to zero on
// each reconcile — the value would look like it kept forgetting itself.
const ITEM_EMBED = 'tab_items(id, product_id, label, qty, unit_price_usd, delivered_qty, product:products(name))'

// ── Reads ─────────────────────────────────────────────────────────────────────

/** Open tabs, oldest first (the ones that have been sitting longest surface first). */
export async function listOpenTabs(sb: SB) {
  const { data, error } = await sb
    .from('tabs')
    .select(`${TAB_COLS}, ${ITEM_EMBED}`)
    .eq('status', 'open')
    .order('opened_at', { ascending: true })
  if (error) throw error
  return data
}

/** Closed + cancelled tabs, newest first, for the history view. Embeds each tab's
 *  items and (for closed tabs) its recorded sale total/tip. `sinceIso` bounds the
 *  window (e.g. last 30 days) so it doesn't fetch every tab ever. */
export async function listClosedTabs(sb: SB, sinceIso?: string) {
  let q = sb
    .from('tabs')
    .select(`${TAB_COLS}, ${ITEM_EMBED}, sale:sales!tabs_sale_id_fkey(total_usd, tip_usd, currency)`)
    .in('status', ['closed', 'void'])
    .order('closed_at', { ascending: false })
  if (sinceIso) q = q.gte('closed_at', sinceIso)
  const { data, error } = await q
  if (error) throw error
  return data
}

/** One tab with its items + each item's product. */
export async function getTab(sb: SB, id: string) {
  const { data, error } = await sb
    .from('tabs')
    .select(`${TAB_COLS}, ${ITEM_EMBED}`)
    .eq('id', id)
    .maybeSingle()
  if (error) throw error
  return data
}

// ── Tab lifecycle ───────────────────────────────────────────────────────────

export async function openTab(sb: SB, input: OpenTabInput): Promise<{ tabId: string }> {
  const { data, error } = await sb
    .from('tabs')
    .insert({ label: input.label, note: input.note ?? null })
    .select('id')
    .single()
  if (error) throw new TabServiceError(error.message, 500)
  return { tabId: data.id as string }
}

/** Rename / set note / cancel (→ void). Cancelling keeps the tab as a void record. */
export async function updateTab(sb: SB, id: string, input: UpdateTabInput): Promise<void> {
  const patch: Record<string, unknown> = {}
  if (input.label !== undefined) patch.label = input.label
  if (input.note  !== undefined) patch.note  = input.note
  if (input.cancel) { patch.status = 'void'; patch.closed_at = new Date().toISOString() }
  if (Object.keys(patch).length === 0) return

  if (input.cancel) {
    // A CHECKED-OUT tab must never be voided from a stale view: its recorded sale would
    // stay live and counted while the tab reads "cancelled" — a permanent revenue/record
    // mismatch. Guard atomically (like checkout_tab's status check); void→void stays
    // idempotent. The right path for a closed tab is reopen, then cancel.
    const { data, error } = await sb.from('tabs').update(patch).eq('id', id).neq('status', 'closed').select('id')
    if (error) throw new TabServiceError(error.message, 500)
    if (!data || data.length === 0) {
      const { data: cur } = await sb.from('tabs').select('status').eq('id', id).maybeSingle()
      if (!cur) throw new TabServiceError('Tab not found.', 404)
      throw new TabServiceError('This tab is already checked out — reopen it to make changes.', 409)
    }
    return
  }

  const { error } = await sb.from('tabs').update(patch).eq('id', id)
  if (error) throw new TabServiceError(error.message, 500)
}

// ── Item edits (open tabs only) ─────────────────────────────────────────────

async function assertOpen(sb: SB, tabId: string): Promise<void> {
  const { data, error } = await sb.from('tabs').select('status').eq('id', tabId).maybeSingle()
  if (error) throw new TabServiceError(error.message, 500)
  if (!data)                    throw new TabServiceError('Tab not found.', 404)
  if (data.status !== 'open')   throw new TabServiceError('This tab is already closed.', 409)
}

/** Add a product to the tab, or bump its qty if already on the tab (one line per product). */
export async function addOrIncrementItem(sb: SB, tabId: string, input: AddTabItemInput): Promise<void> {
  await assertOpen(sb, tabId)
  const qty = input.qty ?? 1

  const { data: existing } = await sb
    .from('tab_items').select('id, qty')
    .eq('tab_id', tabId).eq('product_id', input.productId).maybeSingle()
  if (existing) {
    const { error } = await sb.from('tab_items')
      .update({ qty: Number(existing.qty) + qty }).eq('id', existing.id)
    if (error) throw new TabServiceError(error.message, 500)
    return
  }

  let price = input.unitPrice ?? null
  if (price == null) {
    const { data: p } = await sb.from('products').select('retail_price').eq('id', input.productId).maybeSingle()
    price = p?.retail_price ?? null
  }
  const { error } = await sb.from('tab_items')
    .insert({ tab_id: tabId, product_id: input.productId, qty, unit_price_usd: price })
  if (error) throw new TabServiceError(error.message, 500)
}

export async function updateItem(sb: SB, tabId: string, itemId: string, input: UpdateTabItemInput): Promise<void> {
  await assertOpen(sb, tabId)
  const patch: Record<string, unknown> = {}
  if (input.qty       !== undefined) patch.qty            = input.qty
  if (input.unitPrice !== undefined) patch.unit_price_usd = input.unitPrice

  // delivered_qty is clamped by the `tab_items_clamp_delivered` BEFORE trigger, which
  // covers this path and every other writer atomically. The read-then-write that used to
  // sit here was both redundant and racy (another writer could raise it between the select
  // and the update), and cost an extra round trip on every qty edit.
  const { data, error } = await sb.from('tab_items').update(patch).eq('id', itemId).eq('tab_id', tabId).select('id')
  if (error) throw new TabServiceError(error.message, 500)
  if (!data || data.length === 0) throw new TabServiceError('Item not found on this tab.', 404)
}

export async function removeItem(sb: SB, tabId: string, itemId: string): Promise<void> {
  await assertOpen(sb, tabId)
  const { data, error } = await sb.from('tab_items').delete().eq('id', itemId).eq('tab_id', tabId).select('id')
  if (error) throw new TabServiceError(error.message, 500)
  if (!data || data.length === 0) throw new TabServiceError('Item not found on this tab.', 404)
}

// ── Checkout ────────────────────────────────────────────────────────────────

/**
 * Close the tab into one sale. Reads tab_items server-side (authoritative), mirrors
 * recordSale's COGS + money build, and calls the checkout_tab RPC (which wraps
 * record_sale + the close in one transaction). Idempotent: an already-closed tab
 * returns its recorded sale without re-posting.
 */
export async function checkoutTab(
  sb: SB, tabId: string, input: CheckoutTabInput, ports: { cost: CostPort },
): Promise<{ saleId: string }> {
  const { data: tab, error: tabErr } = await sb
    .from('tabs')
    .select(`status, sale_id, ${ITEM_EMBED}`)
    .eq('id', tabId)
    .maybeSingle()
  if (tabErr) throw new TabServiceError(tabErr.message, 500)
  if (!tab)                     throw new TabServiceError('Tab not found.', 404)
  if (tab.status === 'void')    throw new TabServiceError('This tab was cancelled.', 409)
  if (tab.status === 'closed')  return { saleId: tab.sale_id as string }   // idempotent

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const items = (tab.tab_items ?? []) as any[]
  if (items.length === 0) throw new TabServiceError('This tab has no items to check out.', 409)

  const cost = await ports.cost(sb)
  const lines = items.map(i => ({
    // checkout_tab revalidates (tab_item_id, qty) against the tab INSIDE its lock — the
    // pricing read above happens before it, and a concurrent split payment can shrink the
    // tab in between. record_sale ignores the extra key.
    tab_item_id:    i.id,
    product_id:     i.product_id ?? null,
    label:          i.product_id ? null : (i.label ?? i.product?.name ?? 'Custom item'),
    qty:            Number(i.qty),
    unit_price_usd: Number(i.unit_price_usd ?? 0),
    unit_cost_usd:  i.product_id ? cost.unitCost(i.product_id) : 0,   // custom = no COGS
  }))

  const subtotal = lines.reduce((s, l) => s + l.qty * l.unit_price_usd, 0)
  const discount = input.discountUsd ?? 0
  const total    = Math.max(subtotal - discount, 0)
  const amountOriginal =
    input.currency === 'lbp' && input.usdLbpRate != null ? Math.round(total * input.usdLbpRate) : null

  const p_sale = {
    id:              input.saleId ?? crypto.randomUUID(),
    occurred_at:     input.occurredAt ?? null,   // backdate; null → record_sale defaults to now()
    currency:        input.currency,
    usd_lbp_rate:    input.usdLbpRate ?? null,
    subtotal_usd:    subtotal,
    discount_usd:    discount,
    total_usd:       total,
    tip_usd:         input.tipUsd ?? 0,
    amount_original: amountOriginal,
    channel:         'tab',
    note:            input.note ?? null,
  }

  const { data, error } = await sb.rpc('checkout_tab', { p_tab_id: tabId, p_sale, p_lines: lines })
  if (error) {
    // The in-lock revalidation refused: the tab's lines changed between pricing and
    // commit (a concurrent split payment). 409, not 500 — the caller re-reads and
    // re-prices; a drained offline checkout parks at `failed` with the Reopen exit.
    if (error.message.includes('TAB_CHANGED')) {
      throw new TabServiceError('The table changed while closing — review the bill and try again.', 409)
    }
    // record_sale's replay verdict: this checkout's sale id was superseded by a Reopen.
    // The stale retry loses to the reopen (newer human intent) — 409 parks the drained
    // retry at failed-on-closed, whose Reopen-to-fix exit re-checks-out with a fresh id.
    if (error.message.includes('SALE_SUPERSEDED')) {
      throw new TabServiceError('This bill was reopened after that checkout — review it and check out again.', 409)
    }
    throw new TabServiceError(error.message, 500)
  }
  return { saleId: data as string }
}

/**
 * Split a bill: post one sale for a SUBSET of a tab's items and remove the paid quantities
 * from the tab (it closes when empty). Reads tab_items server-side (authoritative prices +
 * COGS), builds the sale lines exactly like checkoutTab, and carries `tab_item_id` + `qty`
 * on each so the pay_tab_items RPC can decrement the right lines in the same transaction.
 */
export async function payTabItems(
  sb: SB, tabId: string, input: PayTabItemsInput, ports: { cost: CostPort },
): Promise<{ saleId: string; tabClosed?: boolean; alreadyRecorded?: boolean }> {
  // The REPLAY check comes before every pre-check, or the pre-checks defeat the RPC's own
  // idempotency: pay_tab_items was built so a lost-response re-tap is a true no-op
  // (`on conflict (id) do nothing` → return the id), but a retry re-reads the tab first —
  // and a payment that took a line in full then fails "an item is no longer on this tab",
  // a hard 409 for money that was banked. Same id + same tab = the same payment; say so.
  if (input.saleId) {
    const { data: prior, error: priorErr } = await sb
      .from('sales').select('id').eq('id', input.saleId).eq('tab_id', tabId)
      .is('superseded_at', null)   // a reopen-superseded sale is not "recorded" any more
      .maybeSingle()
    if (priorErr) throw new TabServiceError(priorErr.message, 500)
    if (prior) {
      const { data: tabNow } = await sb.from('tabs').select('status').eq('id', tabId).maybeSingle()
      return { saleId: input.saleId, tabClosed: tabNow ? tabNow.status === 'closed' : undefined, alreadyRecorded: true }
    }
  }

  const { data: tab, error: tabErr } = await sb
    .from('tabs')
    .select(`status, ${ITEM_EMBED}`)
    .eq('id', tabId)
    .maybeSingle()
  if (tabErr) throw new TabServiceError(tabErr.message, 500)
  if (!tab)                    throw new TabServiceError('Tab not found.', 404)
  if (tab.status !== 'open')   throw new TabServiceError('This tab is not open.', 409)

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const items = (tab.tab_items ?? []) as any[]
  const byId = new Map(items.map(i => [i.id as string, i]))
  const cost = await ports.cost(sb)

  const lines = input.lines.map(sel => {
    const it = byId.get(sel.tabItemId)
    if (!it) throw new TabServiceError('An item is no longer on this tab — reload and try again.', 409)
    if (sel.qty > Number(it.qty)) throw new TabServiceError('Paying more than is on the tab.', 409)
    return {
      tab_item_id:    it.id,
      product_id:     it.product_id ?? null,
      label:          it.product_id ? null : (it.label ?? it.product?.name ?? 'Custom item'),
      qty:            sel.qty,
      unit_price_usd: Number(it.unit_price_usd ?? 0),
      unit_cost_usd:  it.product_id ? cost.unitCost(it.product_id) : 0,
    }
  })

  const subtotal = lines.reduce((s, l) => s + l.qty * l.unit_price_usd, 0)
  const discount = input.discountUsd ?? 0
  const total    = Math.max(subtotal - discount, 0)
  const amountOriginal =
    input.currency === 'lbp' && input.usdLbpRate != null ? Math.round(total * input.usdLbpRate) : null

  const p_sale = {
    id:              input.saleId ?? crypto.randomUUID(),
    occurred_at:     input.occurredAt ?? null,
    currency:        input.currency,
    usd_lbp_rate:    input.usdLbpRate ?? null,
    subtotal_usd:    subtotal,
    discount_usd:    discount,
    total_usd:       total,
    tip_usd:         input.tipUsd ?? 0,
    amount_original: amountOriginal,
    channel:         'tab',
    note:            input.note ?? null,
  }

  const { data, error } = await sb.rpc('pay_tab_items', { p_tab_id: tabId, p_sale, p_lines: lines })
  if (error) {
    // record_sale's replay verdict (the RPC guard's superseded filter falls through to
    // it): this sale id was reversed by a Reopen — re-charging it is a human decision.
    if (error.message.includes('SALE_SUPERSEDED')) {
      throw new TabServiceError('This bill was reopened after that payment — review it before paying again.', 409)
    }
    throw new TabServiceError(error.message, 500)
  }
  // Whether this payment emptied-and-closed the tab, read back rather than inferred: the
  // client's local copy cannot tell "server closed with me" from "server still open holding
  // a line my unsynced edit removed", and guessing produced either a false 'checked out on
  // another device' conflict or a resurrected ghost line depending on which way it guessed.
  // A follow-up read, not a change to pay_tab_items itself — the money RPC stays untouched.
  // DEGRADE, never throw: the sale committed the moment the RPC returned, and a 500 here
  // made both clients treat a taken payment as failed — applyPaidLines skipped, the paid
  // quantities kept locally, and the next whole-tab sync resurrecting them server-side.
  // An unknown close-state costs only the false-conflict nicety; a discarded committed
  // sale costs money.
  const { data: after, error: afterErr } = await sb
    .from('tabs').select('status').eq('id', tabId).maybeSingle()
  if (afterErr) console.error('[tabs] post-payment status read failed (degrading):', afterErr.message)
  return { saleId: data as string, tabClosed: afterErr ? undefined : after?.status === 'closed' }
}

/**
 * Read-only: was the sale with this client-minted id ever recorded against this tab?
 *
 * The resolve half of the durable-payment-attempt design: after an ambiguous failure
 * (POST committed, response lost) the client holds the attempt and must find out the truth
 * WITHOUT charging — replaying the POST records the payment if it never landed, which is a
 * decision only a human should make. This is the question, side-effect-free.
 */
export async function probePayment(
  sb: SB, tabId: string, saleId: string,
): Promise<{ recorded: boolean; tabClosed?: boolean }> {
  const { data: prior, error } = await sb
    .from('sales').select('id').eq('id', saleId).eq('tab_id', tabId)
    .is('superseded_at', null)   // a reopen-superseded sale is not "recorded" any more
    .maybeSingle()
  if (error) throw new TabServiceError(error.message, 500)
  const { data: tabNow } = await sb.from('tabs').select('status').eq('id', tabId).maybeSingle()
  return { recorded: !!prior, tabClosed: tabNow ? tabNow.status === 'closed' : undefined }
}

/** Reopen a checked-out tab for correction: supersede its live sale (reverse revenue +
 *  produced inventory) and return it to editable, via the reopen_tab RPC. Idempotent. */
export async function reopenTab(sb: SB, tabId: string): Promise<void> {
  const { error } = await sb.rpc('reopen_tab', { p_tab_id: tabId })
  if (error) throw new TabServiceError(error.message, 500)
}

export type TabVersion = {
  id: string; occurredAt: string; businessDate: string
  total: number; discount: number; tip: number; currency: string
  items: { qty: number; name: string }[]
}
/** Tab ids with at least one superseded (revised) sale version since `sinceIso` — for the
 *  "revised" tag in Tables history. */
export async function tabIdsWithRevisions(sb: SB, sinceIso?: string): Promise<Set<string>> {
  let q = sb.from('sales').select('tab_id').not('superseded_at', 'is', null).not('tab_id', 'is', null)
  if (sinceIso) q = q.gte('superseded_at', sinceIso)
  const { data, error } = await q
  if (error) throw error
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return new Set(((data ?? []) as any[]).map(r => r.tab_id as string))
}

/**
 * ALL of a tab's sales in one query, oldest first, partitioned into:
 *  - `versions` — superseded (prior) sale versions, the "Revisions" audit trail;
 *  - `payments` — live (non-superseded) sales, the payments that make up the bill
 *    (a normal checkout is one payment; a split-paid tab is several).
 * One fetch instead of two complementary filters over the identical select.
 */
export async function listTabSales(
  sb: SB, tabId: string,
): Promise<{ versions: TabVersion[]; payments: TabVersion[] }> {
  const { data, error } = await sb
    .from('sales')
    .select('id, occurred_at, business_date, superseded_at, total_usd, discount_usd, tip_usd, currency, sale_lines(qty, label, product:products(name))')
    .eq('tab_id', tabId)
    .order('occurred_at', { ascending: true })
  if (error) throw error
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rows = (data ?? []) as any[]
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const toVersion = (s: any): TabVersion => ({
    id: s.id, occurredAt: s.occurred_at, businessDate: s.business_date,
    total: Number(s.total_usd), discount: Number(s.discount_usd), tip: Number(s.tip_usd), currency: s.currency,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    items: ((s.sale_lines ?? []) as any[]).map(l => ({ qty: Number(l.qty), name: l.product?.name ?? l.label ?? 'Custom item' })),
  })
  return {
    versions: rows.filter(s => s.superseded_at != null).map(toVersion),
    payments: rows.filter(s => s.superseded_at == null).map(toVersion),
  }
}

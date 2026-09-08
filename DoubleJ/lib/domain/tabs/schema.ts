import { z } from 'zod'
import { PRICE_MAX } from '@/lib/domain/money'

const uuid = z.string().uuid()

/**
 * Ceilings on a synced tab line. Exported because the offline client filters lines against
 * them BEFORE sending (lib/features/pos/offline/tabSync.ts): a line the schema would reject
 * 400s the whole tab, which marks it `failed`, and "Retry failed tables" then resends the
 * identical bytes forever. The filter only works if it screens for exactly what this rejects,
 * so the two must read the same number rather than each carrying its own literal.
 */
export const TAB_QTY_MAX = 100_000
export const TAB_PRICE_MAX = PRICE_MAX   // one ceiling for every USD money field — see lib/domain/money
/** String ceilings, same contract. The client REPAIRS these (truncate — display text has a
 *  lossless-enough fix) where the money bounds above BLOCK the sync (a wrong charge has none). */
export const TAB_LABEL_MAX = 80
export const TAB_ITEM_LABEL_MAX = 200
export const TAB_NOTE_MAX = 500
/** Line-count cap per tab, shared with buildSendable's void-truncation. */
export const TAB_MAX_LINES = 500

export const openTabSchema = z.object({
  label: z.string().trim().min(1, 'A table name or number is required').max(TAB_LABEL_MAX),
  note:  z.string().trim().max(500).optional(),
})
export type OpenTabInput = z.infer<typeof openTabSchema>

/** Rename / note / cancel (→ void). At least one field required. */
export const updateTabSchema = z.object({
  label:  z.string().trim().min(1).max(TAB_LABEL_MAX).optional(),
  note:   z.string().trim().max(500).nullable().optional(),
  cancel: z.literal(true).optional(),
}).refine(v => v.label !== undefined || v.note !== undefined || v.cancel !== undefined, {
  message: 'Nothing to update.',
})
export type UpdateTabInput = z.infer<typeof updateTabSchema>

export const addTabItemSchema = z.object({
  productId: uuid,
  qty:       z.number().int().positive().max(100_000).optional(),   // default 1
  unitPrice: z.number().nonnegative().max(TAB_PRICE_MAX).optional(),    // default = product retail
})
export type AddTabItemInput = z.infer<typeof addTabItemSchema>

export const updateTabItemSchema = z.object({
  qty:       z.number().int().positive().max(100_000).optional(),
  unitPrice: z.number().nonnegative().max(TAB_PRICE_MAX).nullable().optional(),
}).refine(v => v.qty !== undefined || v.unitPrice !== undefined, { message: 'Nothing to update.' })
export type UpdateTabItemInput = z.infer<typeof updateTabItemSchema>

/**
 * Checkout a tab into one sale. Line prices already live on tab_items (USD-canonical);
 * `currency` is the tender, an LBP checkout carries the day's rate, and `discountUsd`
 * is an optional bill-level comp. COGS is computed server-side, never trusted here.
 */
export const checkoutTabSchema = z.object({
  currency:    z.enum(['usd', 'lbp']),
  usdLbpRate:  z.number().positive().max(1_000_000_000).optional(),
  discountUsd: z.number().nonnegative().max(TAB_PRICE_MAX).optional(),
  tipUsd:      z.number().nonnegative().max(TAB_PRICE_MAX).optional(),
  occurredAt:  z.string().datetime().optional(),   // backdate the sale; default = now()
  note:        z.string().trim().max(500).optional(),
  saleId:      uuid.optional(),   // offline idempotency: reuse the client-minted sale id
}).refine(s => s.currency !== 'lbp' || s.usdLbpRate != null, {
  message: "An LBP checkout needs the day's rate", path: ['usdLbpRate'],
})
export type CheckoutTabInput = z.infer<typeof checkoutTabSchema>

/**
 * Split a bill: pay a subset of a tab's items. `lines` selects tab_items by id + the qty
 * being paid now (≤ the line's qty — a partial-qty split is allowed). The service reads
 * the tab server-side (authoritative prices/COGS); `currency`/`discountUsd`/`tipUsd`
 * mirror a normal checkout. The paid items are removed from the tab; it closes when empty.
 */
export const payTabItemsSchema = z.object({
  lines: z.array(z.object({
    tabItemId: uuid,
    qty:       z.number().positive().max(TAB_QTY_MAX),
  })).min(1, 'Select at least one item to pay').max(TAB_MAX_LINES),
  currency:    z.enum(['usd', 'lbp']),
  usdLbpRate:  z.number().positive().max(1_000_000_000).optional(),
  discountUsd: z.number().nonnegative().max(TAB_PRICE_MAX).optional(),
  tipUsd:      z.number().nonnegative().max(TAB_PRICE_MAX).optional(),
  occurredAt:  z.string().datetime().optional(),
  note:        z.string().trim().max(500).optional(),
  saleId:      uuid.optional(),   // offline/idempotency: reuse the client-minted sale id
}).refine(s => s.currency !== 'lbp' || s.usdLbpRate != null, {
  message: "An LBP payment needs the day's rate", path: ['usdLbpRate'],
}).refine(s => new Set(s.lines.map(l => l.tabItemId)).size === s.lines.length, {
  // One line per tab item — duplicates would slip past the per-line qty check and over-pay.
  message: 'Each item can appear only once', path: ['lines'],
})
export type PayTabItemsInput = z.infer<typeof payTabItemsSchema>

/** Whole-tab sync payload (offline replay). The route mirrors state via sync_tab and,
 *  when `checkout` is present, posts the sale via checkoutTab (server COGS, idempotent). */
export const syncTabSchema = z.object({
  tab: z.object({
    id:        uuid,
    label:     z.string().trim().min(1).max(TAB_LABEL_MAX),
    status:    z.enum(['open', 'void']),
    note:      z.string().max(TAB_NOTE_MAX).nullable().optional(),
    opened_at: z.string(),
  }),
  items: z.array(z.object({
    id:             uuid,
    product_id:     uuid.nullable().optional(),          // null = custom off-menu line
    label:          z.string().trim().max(TAB_ITEM_LABEL_MAX).nullable().optional(),
    qty:            z.number().positive().max(TAB_QTY_MAX),
    unit_price_usd: z.number().nonnegative().max(TAB_PRICE_MAX).nullable().optional(),
    // MUST be declared: zod strips unknown keys, so an undeclared field is dropped here
    // silently and sync_tab never sees it — the delivery count would reset to 0 on every
    // sync with nothing in the logs to explain it. Optional so an older client still syncs,
    // and nullable because rejecting an explicit null would park the whole tab at 4xx with
    // no way out, when sync_tab's coalesce already handles it as 0.
    delivered_qty:  z.number().nonnegative().max(TAB_QTY_MAX).nullable().optional(),
  }).refine(i => i.product_id != null || (i.label != null && i.label !== ''), {
    message: 'A line needs a product or a custom label',
  })).max(TAB_MAX_LINES),
  checkout: z.object({
    saleId:      uuid,
    currency:    z.enum(['usd', 'lbp']),
    usdLbpRate:  z.number().positive().max(1_000_000_000).optional(),
    discountUsd: z.number().nonnegative().max(TAB_PRICE_MAX).optional(),
    tipUsd:      z.number().nonnegative().max(TAB_PRICE_MAX).optional(),
    occurredAt:  z.string().datetime().optional(),   // backdated offline checkout
    note:        z.string().trim().max(500).optional(),
  }).refine(c => c.currency !== 'lbp' || c.usdLbpRate != null, {
    // The same rule checkoutTabSchema and payTabItemsSchema carry: an LBP sale with no rate
    // would book as zero LBP in day_expected and manufacture a drawer variance.
    message: 'An LBP checkout needs the USD→LBP rate',
  }).nullable().optional(),
}).superRefine((v, ctx) => {
  // sync_tab does a whole-tab delete+reinsert of tab_items, so a duplicate id (PK) or a
  // duplicate non-null product_id (partial-unique index) is a deterministic constraint
  // violation → 500 → the client classifies 5xx as retryable → the tab retries forever.
  // Reject them here (→ 400 → marked `failed`, not looped). Also block a checkout with no
  // items (the sale would 409 and be silently dropped).
  const ids = new Set<string>(), pids = new Set<string>()
  v.items.forEach((it, i) => {
    if (ids.has(it.id)) ctx.addIssue({ code: 'custom', path: ['items', i, 'id'], message: 'Duplicate item id' })
    ids.add(it.id)
    if (it.product_id != null) {
      if (pids.has(it.product_id)) ctx.addIssue({ code: 'custom', path: ['items', i, 'product_id'], message: 'Duplicate product on one tab' })
      pids.add(it.product_id)
    }
  })
  if (v.checkout && v.items.length === 0) {
    ctx.addIssue({ code: 'custom', path: ['checkout'], message: 'Cannot check out a tab with no items' })
  }
})
export type SyncTabInput = z.infer<typeof syncTabSchema>

import { z } from 'zod'
// The ONE money ceiling (see lib/domain/money): the per-sale bounds below share it so
// the offline dry-run's over-limit message is truthful by construction. The day-close
// counted-drawer bounds further down deliberately do NOT — a drawer total is not a
// price, and coupling the two ceilings would tie unrelated domains together.
import { PRICE_MAX } from '../money/money'

const uuid = z.string().uuid()

const saleLineSchema = z.object({
  productId: uuid,
  // Finished goods are discrete units; bound it so a fat-fingered qty can't draw
  // the pool by an absurd amount.
  qty:       z.number().int().positive().max(100_000),
  unitPrice: z.number().nonnegative().max(PRICE_MAX),   // 0 allowed — a comped line still consumes stock
})

/**
 * Record a POS sale. `id` is client-generated (the idempotency key for the Slice-5
 * offline outbox); the service defaults it if absent. Header `discountUsd` and an
 * optional explicit `totalUsd` (packages) are independent of the line sum. Line
 * prices are USD-canonical (menu is USD); `currency` records the tender, and an LBP
 * sale carries the day's rate. COGS is computed server-side, never trusted here.
 */
export const recordSaleSchema = z.object({
  id:          uuid.optional(),
  occurredAt:  z.string().datetime().optional(),   // ISO8601 — a bad temporal string is a 400, not a retried 500
  currency:    z.enum(['usd', 'lbp']),
  usdLbpRate:  z.number().positive().max(1_000_000_000).optional(),
  discountUsd: z.number().nonnegative().max(PRICE_MAX).optional(),
  totalUsd:    z.number().nonnegative().max(PRICE_MAX).optional(),
  tipUsd:      z.number().nonnegative().max(PRICE_MAX).optional(),   // staff tip, not revenue
  /** `quick` (walk-in, the default) or `tab` (set by the tab paths); `external` is a host's
   *  own channel (Mallool's order handover) and never comes from the POS UI. */
  channel:     z.enum(['quick', 'tab', 'external']).optional(),
  /** The business date a backdated sale belongs to; absent → the server derives it. */
  businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD').optional(),
  note:        z.string().trim().max(500).optional(),
  lines:       z.array(saleLineSchema).min(1, 'Add at least one item').max(500),
}).refine(s => s.currency !== 'lbp' || s.usdLbpRate != null, {
  message: "An LBP sale needs the day's rate", path: ['usdLbpRate'],
})
export type RecordSaleInput = z.infer<typeof recordSaleSchema>

/**
 * Close a business day: counted drawer contents in native units per currency.
 * `usdLbpRate` is the closing rate, needed only to express the variance in USD —
 * it never participates in the per-currency reconciliation itself.
 *
 * The mandatory-note-on-variance rule is enforced by a DB check constraint rather
 * than here: the variance is computed server-side from the ledger, so the client
 * cannot know at submit time whether a note will be required.
 */
export const closeDaySchema = z.object({
  businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD'),
  countedUsd:   z.number().nonnegative().max(1_000_000),
  countedLbp:   z.number().nonnegative().max(100_000_000_000),
  usdLbpRate:   z.number().positive().max(1_000_000_000).optional(),
  note:         z.string().trim().max(500).optional(),
})
export type CloseDayInput = z.infer<typeof closeDaySchema>

/** Owner-only sign-off on a close. `reviewed: false` clears a previous review. */
export const reviewDayCloseSchema = z.object({ reviewed: z.boolean() })
export type ReviewDayCloseInput = z.infer<typeof reviewDayCloseSchema>

/**
 * Re-count of an already-closed day. Re-reads expected from the ledger, so it also
 * repairs a close that went stale. A cashier may re-count within 12 hours of the close
 * or its last re-count (`canCashierRecount`, the late-customer case); reaching back
 * further is owner work — enforced in PATCH /api/day-closes/[id].
 */
export const amendDayCloseSchema = z.object({
  countedUsd: z.number().nonnegative().max(1_000_000),
  countedLbp: z.number().nonnegative().max(100_000_000_000),
  usdLbpRate: z.number().positive().max(1_000_000_000).optional(),
  note:       z.string().trim().max(500).optional(),
})
export type AmendDayCloseInput = z.infer<typeof amendDayCloseSchema>

/** PATCH accepts either a sign-off or a re-count. */
export const patchDayCloseSchema = z.union([reviewDayCloseSchema, amendDayCloseSchema])
export type PatchDayCloseInput = z.infer<typeof patchDayCloseSchema>

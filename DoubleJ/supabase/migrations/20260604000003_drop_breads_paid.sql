-- ── Phase 6: drop legacy breads.paid ────────────────────────────────────────
--
-- Payment is order-level as of P2.11 (orders.paid + orders.paid_at,
-- populated by Phase 1's backfill from this column). All code paths have
-- moved over to reading order.paid; this migration drops the now-orphan
-- column.
--
-- `breads.delivered_at` is intentionally NOT dropped here — it's kept as
-- a historical breadcrumb (which physical loaf was handed over when), in
-- case it ever helps adjudicate a customer dispute.
--
-- Idempotent via `drop column if exists`.

alter table breads drop column if exists paid;

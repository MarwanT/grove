-- ── Retire the per-loaf bread-tracker world (2026-07-24) ─────────────────────
-- Phase A is complete and verified: the app runs entirely on products, the POS
-- ledger, orders-as-demand (order_items), bakes-as-batches (bake_items), the
-- finished-goods pool, and reservations. The legacy per-loaf world — individual
-- `breads` with a per-item state machine, `bakers`, and `bread_type_defaults` —
-- has no remaining code (its routes/services/queries were deleted). Drop it.
--
-- KEEP (shared/repurposed): bakes, orders, customer_subscriptions, products,
-- recipes, flour_compositions, ingredients, customers, stores, receipts, and all
-- the Phase-A tables. No kept table has an FK to breads/bakers; the ONE blocker is
-- recipes.type → bread_type_defaults, removed by dropping recipes.type.
--
-- Deferred (still read by kept code, retire with Phase B): orders.paid/paid_at,
-- and the legacy customer_subscriptions.default_type/recipe/flour columns.

-- 1. Legacy-only functions (each reads/writes a table dropped below).
drop function if exists uncancel_order_breads(uuid, timestamptz);
drop function if exists recompute_bake_status(uuid);
drop function if exists reassign_bread(uuid, uuid, numeric, uuid);
drop function if exists rename_bread_type(text, text);
drop function if exists delete_bread_type(text);

-- 2. Break the one KEEP→DROP FK: recipes.type → bread_type_defaults(type).
--    Dropping the column drops its FK constraint with it.
alter table recipes drop column if exists type;

-- 3. Children of breads (cascade-ref breads), then breads itself.
drop table if exists bread_ingredients;
drop table if exists bread_workers;
drop table if exists bread_overheads;
drop table if exists breads;

-- 4. Standalone legacy tables.
drop table if exists bakers;
drop table if exists bread_type_defaults;

-- 5. Legacy sequence (standalone — not owned by the table, so it won't auto-drop).
drop sequence if exists breads_bread_number_seq;

-- RLS policies on the dropped tables vanish with them — nothing else to do.

-- ─────────────────────────────────────────────────────────────────────────────
-- Mallool — reset transactional data for go-live. Run ONCE, before first live use.
--
-- KEEPS all catalog + config + real reference data (NOT touched):
--   products, menu_sections, recipes, recipe_parts, flour_compositions,
--   flour_composition_parts, ingredients, product_bom, stores, additional_costs,
--   customers, customer_subscriptions
--
-- DELETES all transactional / test data:
--   tabs, tab_items, sales, sale_lines, ledger_entries, product_movements,
--   orders, order_items, bakes, bake_items, production_runs, receipts, receipt_items
--
-- ⚠ CONSEQUENCES after you commit:
--   • /stats revenue, COGS and tips → 0 (sales + ledger cleared)
--   • every product's on-hand inventory → 0 (product_movements cleared) — you rebuild
--     it with real production / purchases after launch
--   • order, production and purchase history → gone
--   • tables board + tables history → empty
--   The menu, prices, recipes/COGS data, customers, subscriptions and wholesale
--   partners are all untouched.
--
-- HOW TO RUN — Supabase dashboard → SQL Editor:
--   1. Select STEP 1 only and Run — check the row counts.
--   2. Select STEP 2 and Run — it's a DRY RUN (rolls back), so nothing changes yet.
--   3. When you're happy, change the final  rollback;  to  commit;  and Run STEP 2 again.
-- ─────────────────────────────────────────────────────────────────────────────

-- ═══ STEP 1 — preview: row counts of everything that will be deleted ═══
select 'tabs'              as table_name, count(*) as rows from tabs
union all select 'tab_items',         count(*) from tab_items
union all select 'sales',             count(*) from sales
union all select 'sale_lines',        count(*) from sale_lines
union all select 'ledger_entries',    count(*) from ledger_entries
union all select 'product_movements', count(*) from product_movements
union all select 'orders',            count(*) from orders
union all select 'order_items',       count(*) from order_items
union all select 'bakes',             count(*) from bakes
union all select 'bake_items',        count(*) from bake_items
union all select 'production_runs',   count(*) from production_runs
union all select 'receipts',          count(*) from receipts
union all select 'receipt_items',     count(*) from receipt_items
order by table_name;

-- ═══ STEP 2 — the wipe (DRY RUN by default — rolls back, no changes) ═══
begin;

-- ledger_entries + product_movements aren't cascaded from anything, so clear them first.
delete from ledger_entries;
delete from product_movements;
-- These parents cascade to their children automatically:
delete from tabs;      -- → tab_items
delete from sales;     -- → sale_lines
delete from orders;    -- → order_items
delete from bakes;     -- → bake_items, production_runs
delete from receipts;  -- → receipt_items

rollback;   -- ← SAFETY: nothing is deleted until you change this to  commit;

-- ─────────────────────────────────────────────────────────────────────────────
-- NOT deleted, on purpose: customers, customer_subscriptions, stores. These are real
-- records — the migrated customers, your weekly-subscription clients, wholesale
-- partners, and the required Mallool / Marwan / Khalil accounts (used by inventory,
-- staff-consumption and reassign). They are not test transactions. If you genuinely
-- want them gone too, tell me — it needs careful ordering and re-seeding those three
-- accounts, so I'll write that as a separate, deliberate step.
-- ─────────────────────────────────────────────────────────────────────────────

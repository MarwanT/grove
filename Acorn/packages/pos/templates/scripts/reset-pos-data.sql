-- ─────────────────────────────────────────────────────────────────────────────
-- __APP_NAME__ — reset Acorn POS transactional data for go-live. Run ONCE, before
-- first live use. (Acorn POS template: rendered by `npx acorn-pos render`.)
--
-- KEEPS catalog + config: products, menu_sections, acorn_pos_settings, profiles.
-- DELETES all transactional / test data: tabs, tab_items, sales, sale_lines,
--   ledger_entries, day_closes — and clears the open business day.
--
-- ⚠ After you commit: /stats revenue and tips → 0, tables board + history → empty,
--   every day close gone. The menu and prices are untouched.
--
-- HOW TO RUN — Supabase dashboard → SQL Editor (or psql against the project):
--   1. Select STEP 1 only and Run — check the row counts.
--   2. Select STEP 2 and Run — it's a DRY RUN (rolls back), so nothing changes yet.
--   3. When you're happy, change the final  rollback;  to  commit;  and Run STEP 2 again.
-- Back up first: scripts/backup_prod_db.sh must log SUCCESS before this runs on a live DB.
-- ─────────────────────────────────────────────────────────────────────────────

-- ═══ STEP 1 — preview: row counts of everything that will be deleted ═══
select 'tabs'                as table_name, count(*) as rows from tabs
union all select 'tab_items',      count(*) from tab_items
union all select 'sales',          count(*) from sales
union all select 'sale_lines',     count(*) from sale_lines
union all select 'ledger_entries', count(*) from ledger_entries
union all select 'day_closes',     count(*) from day_closes
order by table_name;

-- ═══ STEP 2 — the wipe (DRY RUN by default — rolls back, no changes) ═══
begin;

-- ledger_entries and day_closes are not cascaded from anything, so clear them first.
delete from ledger_entries;
delete from day_closes;
-- These parents cascade to their children:
delete from tabs;      -- → tab_items
delete from sales;     -- → sale_lines
update acorn_pos_settings set open_business_date = null, updated_at = now() where id = 1;

rollback;   -- ← SAFETY: nothing is deleted until you change this to  commit;

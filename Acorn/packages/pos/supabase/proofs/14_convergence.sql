-- Convergence: a pre-baseline database (Mallool's shape) with rows near midnight,
-- then the three baseline files again → business_date is the LOCAL calendar date of
-- each row, never current_date; channel = 'tab' where tab_id is set.
-- Simulated by removing what the baseline added, inside this rolled-back transaction.
drop trigger acorn_pos_stamp_sales on sales;
drop trigger acorn_pos_stamp_tabs  on tabs;
drop trigger ledger_marks_close_stale on ledger_entries;   -- Mallool's version keys on occurred_at casts
alter table sales          drop column business_date, drop column channel;
alter table ledger_entries drop column business_date;
alter table tabs           drop column business_date;
alter table day_closes     drop column amended_at;
alter table products       drop column unit_cost_usd;

insert into tabs (id, label, status, opened_at) values
  ('00000000-0000-4000-8000-000000001400', 'late', 'closed', '2026-07-01T20:30:00Z');   -- 23:30 local 07-01
insert into sales (id, occurred_at, currency, total_usd, tab_id) values
  ('00000000-0000-4000-8000-000000001401', '2026-07-01T20:59:00Z', 'usd', 10, null),                                     -- 23:59 local 07-01
  ('00000000-0000-4000-8000-000000001402', '2026-07-01T21:01:00Z', 'usd', 20, '00000000-0000-4000-8000-000000001400');   -- 00:01 local 07-02
insert into ledger_entries (occurred_at, direction, category, amount_usd, sale_id) values
  ('2026-07-01T20:59:00Z', 'in', 'sale_revenue', 10, '00000000-0000-4000-8000-000000001401'),
  ('2026-07-01T21:01:00Z', 'in', 'sale_revenue', 20, '00000000-0000-4000-8000-000000001402'),
  ('2026-07-01T20:59:00Z', 'out', 'cash_variance', 1, null);   -- 23:59 local, the day-close variance row

\i supabase/migrations/20260909000001_acorn_pos_baseline_tables.sql
\i supabase/migrations/20260909000002_acorn_pos_baseline_functions.sql
\i supabase/migrations/20260909000003_acorn_pos_baseline_triggers_defaults_grants.sql

do $$ begin
  assert (select business_date from sales where id = '00000000-0000-4000-8000-000000001401') = '2026-07-01', '23:59 local → 07-01';
  assert (select business_date from sales where id = '00000000-0000-4000-8000-000000001402') = '2026-07-02', '00:01 local → 07-02';
  assert (select channel from sales where id = '00000000-0000-4000-8000-000000001401') = 'quick', 'no tab → quick';
  assert (select channel from sales where id = '00000000-0000-4000-8000-000000001402') = 'tab',   'tab_id → tab';
  assert (select business_date from ledger_entries where sale_id = '00000000-0000-4000-8000-000000001402') = '2026-07-02', 'ledger from its sale';
  assert (select business_date from ledger_entries where category = 'cash_variance') = '2026-07-01', 'variance row from its own instant';
  assert (select business_date from tabs where id = '00000000-0000-4000-8000-000000001400') = '2026-07-01', 'tab from opened_at';
  assert (select count(*) from sales where business_date = current_date) = 0, 'never current_date';
  assert (select column_name from information_schema.columns where table_name = 'day_closes' and column_name = 'amended_at') is not null, 'amended_at re-added';
  assert (select count(*) from pg_trigger where tgname in ('acorn_pos_stamp_sales', 'acorn_pos_stamp_tabs')) = 2, 'triggers re-created';
  -- And the stamped path works again on the converged schema.
  perform pg_temp.sale('00000000-0000-4000-8000-000000001403', '2026-07-02T21:30:00Z', 5);
  assert (select business_date from sales where id = '00000000-0000-4000-8000-000000001403') = '2026-07-03', 'trigger stamps after convergence';
end $$;

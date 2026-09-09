-- Round 2 (reviewer B) — IDEMPOTENCY OVER LIVE DATA.
-- scripts/db-proofs.sh applies the three baseline files twice from EMPTY. A host applies
-- them again on every `supabase db push`, over a database full of money — and file 1's
-- convergence blocks contain UPDATEs, not just `if not exists`. This proof builds a
-- realistic live state (rows in all nine tables, a closed day, an OPEN explicit day, an
-- open tab, a stale flag) and applies all three files a THIRD time on top of it, then
-- asserts that not one row, figure, flag, or piece of runtime state moved.
--
-- The dangerous shapes it would catch: a backfill re-deriving business_date from
-- occurred_at (which would silently re-file every explicit-mode after-midnight sale onto
-- the wrong day), a re-seed of acorn_pos_settings resetting open_business_date or the mode,
-- an `alter column ... set default` firing on existing rows, a dropped-and-recreated
-- function losing its grant, or a duplicated trigger firing the stamp twice.
--
-- Note: unlike every other proof this one runs psql meta-commands (\i), so it must be piped
-- through psql exactly as db-proofs.sh does, from the package root.
select pg_temp.mode('explicit');
do $$
declare v_c uuid;
begin
  insert into menu_sections (id, name) values ('00000000-0000-4000-8000-00000000a801', 'Drinks');
  update products set section_id = '00000000-0000-4000-8000-00000000a801';

  -- 03-20: a tab checked out with a tip, closed short a dollar (so the close carries a
  -- non-zero variance, a note, and a posted cash_variance row).
  perform pg_temp.tab('00000000-0000-4000-8000-00000000a810', pg_temp.lt('2026-03-20 12:00'));
  perform checkout_tab('00000000-0000-4000-8000-00000000a810',
    pg_temp.tab_sale('00000000-0000-4000-8000-00000000a811', pg_temp.lt('2026-03-20 12:30'), 11) || '{"tip_usd":2}'::jsonb,
    pg_temp.tab_lines('00000000-0000-4000-8000-00000000a810'));
  v_c := close_day('2026-03-20', 12, 0, null, 'short a dollar');
  update day_closes set closed_at = pg_temp.lt('2026-03-20 23:30') where id = v_c;
  -- and a late drain, so the close is left STALE
  perform pg_temp.sale('00000000-0000-4000-8000-00000000a812', pg_temp.lt('2026-03-20 23:00'), 4);
  assert (select stale_at from day_closes where id = v_c) is not null, 'the fixture leaves a stale close';

  -- 03-21: an OPEN explicit day, an open tab, and a sale rung after midnight on 03-22 that
  -- belongs to 03-21 — the row a naive re-backfill would move.
  perform pg_temp.tab('00000000-0000-4000-8000-00000000a820', pg_temp.lt('2026-03-21 12:00'));
  perform pg_temp.sale('00000000-0000-4000-8000-00000000a821', pg_temp.lt('2026-03-21 13:00'), 7);
  perform pg_temp.sale('00000000-0000-4000-8000-00000000a822', pg_temp.lt('2026-03-22 00:40'), 5);
  assert (select business_date from sales where id = '00000000-0000-4000-8000-00000000a822') = '2026-03-21',
         'the after-midnight sale belongs to the open day';
  assert pg_temp.open_day() = '2026-03-21', 'and 03-21 is open';
end $$;

create temp table round2_before as
  select (select count(*) from sales)          sales,
         (select count(*) from sale_lines)     sale_lines,
         (select count(*) from tabs)           tabs,
         (select count(*) from tab_items)      tab_items,
         (select count(*) from ledger_entries) ledger,
         (select count(*) from day_closes)     closes,
         (select count(*) from products)       products,
         (select count(*) from menu_sections)  sections,
         (select count(*) from acorn_pos_settings)                   settings_rows,
         (select open_business_date from acorn_pos_settings where id = 1) open_day,
         (select business_day_mode  from acorn_pos_settings where id = 1) mode,
         (select time_zone          from acorn_pos_settings where id = 1) tz,
         (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public')                               fns,
         (select count(*) from pg_trigger where not tgisinternal)    trgs,
         (select md5(string_agg(x, '|' order by x)) from (
            select s.id::text || s.occurred_at::text || s.business_date::text || s.total_usd::text
                || s.tip_usd::text || s.channel || coalesce(s.superseded_at::text, '-')
            from sales s) t(x))                                      sales_hash,
         (select md5(string_agg(x, '|' order by x)) from (
            select l.business_date::text || l.category || l.amount_usd::text || l.occurred_at::text
            from ledger_entries l) t(x))                             ledger_hash,
         (select md5(string_agg(x, '|' order by x)) from (
            select d.business_date::text || d.expected_usd::text || d.variance_usd::text
                || d.closed_at::text || coalesce(d.stale_at::text, '-') || coalesce(d.amended_at::text, '-')
            from day_closes d) t(x))                                 closes_hash,
         (select md5(string_agg(x, '|' order by x)) from (
            select t2.id::text || t2.status || t2.business_date::text from tabs t2) t(x)) tabs_hash;

\i supabase/migrations/20260909000001_acorn_pos_baseline_tables.sql
\i supabase/migrations/20260909000002_acorn_pos_baseline_functions.sql
\i supabase/migrations/20260909000003_acorn_pos_baseline_triggers_defaults_grants.sql

do $$
declare b round2_before; a round2_before;
begin
  select * into b from round2_before;
  select (select count(*) from sales), (select count(*) from sale_lines),
         (select count(*) from tabs),  (select count(*) from tab_items),
         (select count(*) from ledger_entries), (select count(*) from day_closes),
         (select count(*) from products), (select count(*) from menu_sections),
         (select count(*) from acorn_pos_settings),
         (select open_business_date from acorn_pos_settings where id = 1),
         (select business_day_mode  from acorn_pos_settings where id = 1),
         (select time_zone          from acorn_pos_settings where id = 1),
         (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'),
         (select count(*) from pg_trigger where not tgisinternal),
         (select md5(string_agg(x, '|' order by x)) from (
            select s.id::text || s.occurred_at::text || s.business_date::text || s.total_usd::text
                || s.tip_usd::text || s.channel || coalesce(s.superseded_at::text, '-')
            from sales s) t(x)),
         (select md5(string_agg(x, '|' order by x)) from (
            select l.business_date::text || l.category || l.amount_usd::text || l.occurred_at::text
            from ledger_entries l) t(x)),
         (select md5(string_agg(x, '|' order by x)) from (
            select d.business_date::text || d.expected_usd::text || d.variance_usd::text
                || d.closed_at::text || coalesce(d.stale_at::text, '-') || coalesce(d.amended_at::text, '-')
            from day_closes d) t(x)),
         (select md5(string_agg(x, '|' order by x)) from (
            select t2.id::text || t2.status || t2.business_date::text from tabs t2) t(x))
    into a;
  if a is distinct from b then
    raise exception 'the third apply CHANGED live state. before: % / after: %', b, a;
  end if;
  -- Named separately so a failure says which one moved rather than "the row differs".
  assert a.open_day = '2026-03-21',  'the open explicit day survived the re-apply';
  assert a.mode     = 'explicit',    'the mode survived (the settings seed is on-conflict-do-nothing)';
  assert a.fns      = b.fns,         'no function was duplicated by an accidental overload';
  assert a.trgs     = b.trgs,        'no trigger was duplicated';
end $$;

-- The grants must survive the re-apply too: file 2 replaces every function body, and a
-- `create or replace` that changed a signature would leave the OLD one behind with
-- Supabase's default PUBLIC execute. Re-assert the lock after the third pass.
do $$
declare v_leaks text;
begin
  select string_agg(p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')', ', ')
    into v_leaks
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and (has_function_privilege('anon', p.oid, 'execute')
      or has_function_privilege('authenticated', p.oid, 'execute'));
  assert v_leaks is null, format('after the third apply these are callable by anon/authenticated: %s', v_leaks);
end $$;

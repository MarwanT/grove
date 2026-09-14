-- Round 2 (reviewer B) — PRIVILEGES, executed rather than inspected.
-- Proof 02 asks the catalog (has_function_privilege, a select on one table). This one puts
-- the session INTO the browser roles and actually runs every money function and every DML
-- shape against every module table, with rows present. Anything that succeeds is money the
-- publishable key can move.
--
-- Two different refusals are accepted, because Postgres gives two:
--   * a missing GRANT raises insufficient_privilege — the posture since the grants file
--     revoked DML from the browser roles (they get no grant on any module table);
--   * RLS with zero policies is SILENT on select/update/delete — it returns zero rows.
-- The loops swallow the raise and assert the row counts, so the proof holds under either
-- lock and fails only when a role can actually read or move money.

-- Rows the roles could steal or destroy if the posture leaked.
insert into menu_sections (id, name) values ('00000000-0000-4000-8000-000000009801', 'Drinks');
insert into tabs (id, label, opened_at) values ('00000000-0000-4000-8000-000000009810', 'P', now());
insert into tab_items (id, tab_id, product_id, qty, unit_price_usd)
  values ('00000000-0000-4000-8000-000000009811', '00000000-0000-4000-8000-000000009810',
          '00000000-0000-4000-8000-000000000001', 1, 3);
select record_sale(
  jsonb_build_object('id', '00000000-0000-4000-8000-000000009820', 'occurred_at', now(),
                     'currency', 'usd', 'subtotal_usd', 42, 'total_usd', 42, 'tip_usd', 1),
  jsonb_build_array(jsonb_build_object('product_id', '00000000-0000-4000-8000-000000000001',
                                       'qty', 1, 'unit_price_usd', 42, 'unit_cost_usd', 1)));
-- A close row, seeded directly (close_day would refuse over the open tab above).
select pg_temp.closed(acorn_pos_local_date(now()), now());

do $$
declare
  v_role text; v_tbl text; v_leaks text := ''; v_n bigint;
  v_tables text[] := array['acorn_pos_settings','menu_sections','products','sales','tabs',
                           'tab_items','sale_lines','ledger_entries','day_closes'];
begin
  -- Every table holds at least one row, or a "0 rows" result would prove nothing.
  foreach v_tbl in array v_tables loop
    execute format('select count(*) from %I', v_tbl) into v_n;
    assert v_n > 0, format('fixture gap: %s is empty, so the RLS assertions would be vacuous', v_tbl);
  end loop;

  foreach v_role in array array['anon','authenticated'] loop
    execute format('set local role %I', v_role);
    foreach v_tbl in array v_tables loop
      begin
        execute format('select count(*) from %I', v_tbl) into v_n;
        if v_n > 0 then v_leaks := v_leaks || format(' %s:%s/SELECT(%s rows)', v_role, v_tbl, v_n); end if;
      exception when others then null; end;
      begin
        execute format('update %I set created_at = created_at', v_tbl);
        get diagnostics v_n = row_count;
        if v_n > 0 then v_leaks := v_leaks || format(' %s:%s/UPDATE(%s)', v_role, v_tbl, v_n); end if;
      exception when others then null; end;
      begin
        execute format('delete from %I', v_tbl);
        get diagnostics v_n = row_count;
        if v_n > 0 then v_leaks := v_leaks || format(' %s:%s/DELETE(%s)', v_role, v_tbl, v_n); end if;
      exception when others then null; end;
    end loop;
    -- INSERT shapes that satisfy every constraint, so only the posture can refuse them.
    begin
      execute $q$ insert into sales (id, occurred_at, business_date, currency, total_usd)
                  values (gen_random_uuid(), now(), current_date, 'usd', 1) $q$;
      v_leaks := v_leaks || format(' %s/INSERT-sales', v_role);
    exception when others then null; end;
    begin
      execute $q$ insert into ledger_entries (occurred_at, business_date, direction, category, amount_usd)
                  values (now(), current_date, 'in', 'sale_revenue', 1) $q$;
      v_leaks := v_leaks || format(' %s/INSERT-ledger', v_role);
    exception when others then null; end;
    begin
      execute $q$ insert into day_closes (business_date, counted_usd, counted_lbp, expected_usd,
                                          expected_lbp, variance_usd, variance_lbp)
                  values (date '1999-01-01', 0, 0, 0, 0, 0, 0) $q$;
      v_leaks := v_leaks || format(' %s/INSERT-day_closes', v_role);
    exception when others then null; end;
    -- The settings row decides the business-day model for the whole install.
    begin
      execute $q$ update acorn_pos_settings set business_day_mode = 'calendar', time_zone = 'UTC' where id = 1 $q$;
      get diagnostics v_n = row_count;
      if v_n > 0 then v_leaks := v_leaks || format(' %s/UPDATE-settings(%s)', v_role, v_n); end if;
    exception when others then null; end;
    reset role;
  end loop;
  if v_leaks <> '' then raise exception 'DML reachable from the browser roles:%', v_leaks; end if;
end $$;

-- Every module function, CALLED as anon and as authenticated. An `insufficient_privilege`
-- is the only acceptable outcome: any other error proves the body ran.
do $$
declare
  v_role text; v_sql text; v_leaks text := '';
  v_calls text[] := array[
    'select acorn_pos_time_zone()',
    'select acorn_pos_local_date(now())',
    'select acorn_pos_day_end(current_date)',
    'select acorn_pos_business_date(now())',
    'select acorn_pos_sale_replay_verdict(gen_random_uuid())',
    $q$select record_sale('{"id":"00000000-0000-4000-8000-000000009899","currency":"usd","total_usd":9}'::jsonb, '[]'::jsonb)$q$,
    $q$select checkout_tab('00000000-0000-4000-8000-000000009810','{"id":"00000000-0000-4000-8000-00000000989a","currency":"usd","total_usd":9}'::jsonb,'[]'::jsonb)$q$,
    $q$select pay_tab_items('00000000-0000-4000-8000-000000009810','{"id":"00000000-0000-4000-8000-00000000989b","currency":"usd","total_usd":9}'::jsonb,'[]'::jsonb)$q$,
    $q$select sync_tab('{"id":"00000000-0000-4000-8000-000000009810","label":"X"}'::jsonb,'[]'::jsonb)$q$,
    $q$select reopen_tab('00000000-0000-4000-8000-000000009810')$q$,
    $q$select amend_sale_tip('00000000-0000-4000-8000-000000009820', 500)$q$,
    $q$select amend_sale_date('00000000-0000-4000-8000-000000009820', now())$q$,
    'select * from day_expected(current_date)',
    $q$select close_day(current_date, 0, 0)$q$,
    $q$select amend_day_close(gen_random_uuid(), 0, 0)$q$,
    'select * from list_pos_sales()',
    'select * from list_quick_sales()',
    'select * from sales_revenue_cogs()',
    'select * from top_products_by_revenue()'];
begin
  foreach v_role in array array['anon','authenticated'] loop
    foreach v_sql in array v_calls loop
      execute format('set local role %I', v_role);
      begin
        execute v_sql;
        v_leaks := v_leaks || format(' %s EXECUTED[%s]', v_role, left(v_sql, 46));
      exception
        when insufficient_privilege then null;
        when others then
          v_leaks := v_leaks || format(' %s RAN-THEN-FAILED[%s → %s]', v_role, left(v_sql, 34), sqlerrm);
      end;
      reset role;
    end loop;
  end loop;
  if v_leaks <> '' then raise exception 'Functions reachable from the browser roles:%', v_leaks; end if;
end $$;

-- What the posture rests on, both locks named: no browser role holds DML on any public
-- table (the grants file), and every public table has RLS on (the tables file) — so a
-- future table that forgets either still fails here; the server role holds DML on all.
do $$
declare v_missing text;
begin
  select string_agg(c.relname, ', ') into v_missing
  from pg_class c
  where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and not c.relrowsecurity;
  assert v_missing is null, format('table(s) without RLS: %s', v_missing);
  select string_agg(c.relname || '/' || r, ', ') into v_missing
  from pg_class c, unnest(array['anon','authenticated']) r
  where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
    and (has_table_privilege(r, c.oid, 'select') or has_table_privilege(r, c.oid, 'insert')
         or has_table_privilege(r, c.oid, 'update') or has_table_privilege(r, c.oid, 'delete'));
  assert v_missing is null, format('browser role holds a DML grant: %s', v_missing);
  -- sequences and views too: hosted Supabase's default privileges grant the browser roles
  -- `all on sequences`, so a future sequence would leak past a tables-only census.
  select string_agg(c.relname || '/' || r, ', ') into v_missing
  from pg_class c, unnest(array['anon','authenticated']) r
  where c.relnamespace = 'public'::regnamespace
    and ((c.relkind = 'S' and (has_sequence_privilege(r, c.oid, 'usage') or has_sequence_privilege(r, c.oid, 'select') or has_sequence_privilege(r, c.oid, 'update')))
      or (c.relkind in ('v', 'm') and has_table_privilege(r, c.oid, 'select')));
  assert v_missing is null, format('browser role holds a sequence/view grant: %s', v_missing);
  select string_agg(c.relname, ', ') into v_missing
  from pg_class c
  where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
    and not (has_table_privilege('service_role', c.oid, 'select') and has_table_privilege('service_role', c.oid, 'insert')
             and has_table_privilege('service_role', c.oid, 'update') and has_table_privilege('service_role', c.oid, 'delete'));
  assert v_missing is null, format('service_role lacks DML on: %s', v_missing);
end $$;

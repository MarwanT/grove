-- The browser roles can execute nothing and read nothing; service_role can.
select pg_temp.sale('00000000-0000-4000-8000-000000000201', now() - interval '1 hour', 10);

set local role authenticated;
select pg_temp.raises(
  $q$ select record_sale('{"id":"00000000-0000-4000-8000-000000000202","currency":"usd","total_usd":1}'::jsonb, '[]'::jsonb) $q$,
  '%permission denied for function record_sale%');
select pg_temp.raises($q$ select close_day(current_date, 0, 0) $q$, '%permission denied for function close_day%');
select pg_temp.raises($q$ select list_pos_sales() $q$, '%permission denied for function list_pos_sales%');
-- No DML grant at all for the browser roles (RLS with zero policies is the second lock).
select pg_temp.raises($q$ select count(*) from sales $q$, '%permission denied for table sales%');
select pg_temp.raises($q$ insert into menu_sections (name) values ('x') $q$, '%permission denied for table menu_sections%');
reset role;

set local role anon;
select pg_temp.raises($q$ select acorn_pos_business_date(now()) $q$, '%permission denied for function acorn_pos_business_date%');
reset role;

set local role service_role;
do $$ begin
  assert (select count(*) from sales) = 1, 'service_role sees the row';
  assert acorn_pos_business_date(now()) is not null, 'service_role executes';
end $$;
reset role;

do $$ begin
  assert exists (
    select 1 from pg_default_acl d join pg_namespace n on n.oid = d.defaclnamespace
    where n.nspname = 'public' and d.defaclobjtype = 'f'),
    'the default-privileges backstop on functions is recorded';
end $$;

-- Every module function, not a sample: file 3's revoke/grant list is hand-maintained, and
-- Supabase grants EXECUTE to public on a new function by default. A 23rd function without
-- its pair fails here by name. (Bite: comment out one pair in file 3.)
do $$
declare r record; v_bad text := '';
begin
  for r in
    select p.oid::regprocedure as sig
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in (
      'acorn_pos_time_zone','acorn_pos_local_date','acorn_pos_day_end','acorn_pos_business_date',
      'acorn_pos_stamp_business_date','acorn_pos_sale_replay_verdict',
      'record_sale','checkout_tab','pay_tab_items','sync_tab','reopen_tab',
      'amend_sale_tip','amend_sale_date','day_expected','close_day','amend_day_close',
      'mark_day_close_stale','clamp_tab_item_delivered',
      'list_pos_sales','list_quick_sales','sales_revenue_cogs','top_products_by_revenue')
  loop
    if has_function_privilege('anon', r.sig, 'EXECUTE')
       or has_function_privilege('authenticated', r.sig, 'EXECUTE')
       or not has_function_privilege('service_role', r.sig, 'EXECUTE') then
      v_bad := v_bad || ' ' || r.sig::text;
    end if;
  end loop;
  assert v_bad = '', 'functions with the wrong grants:' || v_bad;
end $$;

-- The browser roles can execute nothing and read nothing; service_role can.
select pg_temp.sale('00000000-0000-4000-8000-000000000201', now() - interval '1 hour', 10);

set local role authenticated;
select pg_temp.raises(
  $q$ select record_sale('{"id":"00000000-0000-4000-8000-000000000202","currency":"usd","total_usd":1}'::jsonb, '[]'::jsonb) $q$,
  '%permission denied for function record_sale%');
select pg_temp.raises($q$ select close_day(current_date, 0, 0) $q$, '%permission denied for function close_day%');
select pg_temp.raises($q$ select list_pos_sales() $q$, '%permission denied for function list_pos_sales%');
do $$ begin
  -- RLS with zero policies: the row exists, authenticated sees nothing (no error, no rows).
  assert (select count(*) from sales) = 0, 'authenticated must see zero sales rows';
end $$;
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

-- The baseline applied twice (the runner did that) leaves exactly the declared shape.
do $$
declare v_fns int; v_names int; v_rls int; v_policies int;
begin
  select count(*), count(distinct p.proname) into v_fns, v_names
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname in (
    'acorn_pos_time_zone','acorn_pos_local_date','acorn_pos_day_end','acorn_pos_business_date',
    'acorn_pos_stamp_business_date','acorn_pos_sale_replay_verdict',
    'record_sale','checkout_tab','pay_tab_items','sync_tab','reopen_tab',
    'amend_sale_tip','amend_sale_date','day_expected','close_day','amend_day_close',
    'mark_day_close_stale','clamp_tab_item_delivered',
    'list_pos_sales','list_quick_sales','sales_revenue_cogs','top_products_by_revenue');
  assert v_names = 22, format('22 module functions expected, found %s', v_names);
  assert v_fns = 22,   format('one overload each expected, found %s signatures', v_fns);

  select count(*) into v_rls from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relrowsecurity and c.relname in
    ('acorn_pos_settings','menu_sections','products','sales','tabs','tab_items','sale_lines','ledger_entries','day_closes');
  assert v_rls = 9, format('RLS enabled on 9 tables expected, found %s', v_rls);

  select count(*) into v_policies from pg_policies where schemaname = 'public' and tablename in
    ('acorn_pos_settings','menu_sections','products','sales','tabs','tab_items','sale_lines','ledger_entries','day_closes');
  assert v_policies = 0, format('zero policies expected, found %s', v_policies);

  assert (select count(*) from acorn_pos_settings) = 1, 'exactly one settings row';
  assert (select count(*) from pg_trigger where tgname in
    ('acorn_pos_stamp_sales','acorn_pos_stamp_tabs','ledger_marks_close_stale','tab_items_clamp_delivered')) = 4,
    'the four triggers exist';
  assert (select conname from pg_constraint where conname = 'sales_tab_id_fkey') is not null, 'sales_tab_id_fkey';
  assert (select conname from pg_constraint where conname = 'sales_channel_check') is not null, 'sales_channel_check';
end $$;

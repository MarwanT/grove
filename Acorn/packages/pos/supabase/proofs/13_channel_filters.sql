-- quick / tab / external rows: the two lists filter by channel; the aggregate counts all.
select pg_temp.sale('00000000-0000-4000-8000-000000001301', now() - interval '3 hours', 10, 'quick');
select pg_temp.sale('00000000-0000-4000-8000-000000001302', now() - interval '2 hours', 20, 'external');
select pg_temp.tab('00000000-0000-4000-8000-000000001300');
select checkout_tab('00000000-0000-4000-8000-000000001300',
  pg_temp.tab_sale('00000000-0000-4000-8000-000000001303', now() - interval '1 hour', 11),
  pg_temp.tab_lines('00000000-0000-4000-8000-000000001300'));
-- A split payment on a second tab, then the rest: both are 'tab', neither is a quick sale.
select pg_temp.tab('00000000-0000-4000-8000-000000001310');
select pay_tab_items('00000000-0000-4000-8000-000000001310',
  pg_temp.tab_sale('00000000-0000-4000-8000-000000001304', now() - interval '50 minutes', 3),
  jsonb_build_array(jsonb_build_object('tab_item_id', '00000000-0000-4000-8000-000000001311',
    'product_id', '00000000-0000-4000-8000-000000000001', 'qty', 1, 'unit_price_usd', 3, 'unit_cost_usd', 1)));
do $$ begin
  assert (select count(*) from list_quick_sales()) = 1, 'quick list: quick only';
  assert (select id from list_quick_sales()) = '00000000-0000-4000-8000-000000001301', 'the quick sale';
  assert (select business_date from list_quick_sales()) = acorn_pos_local_date(now() - interval '3 hours'), 'quick list carries business_date';
  assert (select count(*) from list_pos_sales()) = 3, 'pos list: quick + tab (checkout + split), not external';
  assert (select array_agg(channel order by occurred_at) from list_pos_sales()) = array['quick','tab','tab'], 'channels in the pos list';
  assert (select tab_label from list_pos_sales() where id = '00000000-0000-4000-8000-000000001303') is not null, 'tab label on a checkout';
  assert (select tab_label from list_pos_sales() where id = '00000000-0000-4000-8000-000000001301') is null, 'no label on a quick sale';
  assert (select count(*) from list_pos_sales(null, 2000, acorn_pos_local_date(now()))) = 3, 'filtered by business date (all today)';
  assert (select count(*) from list_pos_sales(null, 2000, '2000-01-01')) = 0, 'filtered by another date';
  assert (select sale_count from sales_revenue_cogs()) = 4, 'aggregate counts every live sale, external included';
  assert (select revenue from sales_revenue_cogs()) = 44, '10 + 20 + 11 + 3';
  assert (select count(*) from top_products_by_revenue()) = 2, 'two products';
  -- A superseded version disappears from every read.
  perform reopen_tab('00000000-0000-4000-8000-000000001300');
  assert (select count(*) from list_pos_sales()) = 2, 'superseded checkout hidden';
  assert (select sale_count from sales_revenue_cogs()) = 3, 'and not counted';
end $$;

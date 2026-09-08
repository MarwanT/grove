-- pay_tab_items: the same id twice posts once; after a reopen the same id raises.
do $$
declare v_tab uuid := '00000000-0000-4000-8000-000000000600'; v_s1 uuid := '00000000-0000-4000-8000-000000000601';
        v_s2 uuid := '00000000-0000-4000-8000-000000000602';
        v_line jsonb; v_got uuid;
begin
  perform pg_temp.tab(v_tab);
  -- Pay 1 of the 2 espressos (item …0601 in the fixture's numbering: overlay put '1' in the last char).
  v_line := jsonb_build_array(jsonb_build_object(
    'tab_item_id', '00000000-0000-4000-8000-000000000601', 'product_id', '00000000-0000-4000-8000-000000000001',
    'qty', 1, 'unit_price_usd', 3, 'unit_cost_usd', 1));
  v_got := pay_tab_items(v_tab, pg_temp.tab_sale(v_s1, now() - interval '30 minutes', 3), v_line);
  assert v_got = v_s1, 'first split returns the id';
  assert (select qty from tab_items where id = '00000000-0000-4000-8000-000000000601') = 1, 'one espresso left';
  assert (select delivered_qty from tab_items where id = '00000000-0000-4000-8000-000000000601') = 1, 'paid units took their served status (2 − 1)';
  assert (select status from tabs where id = v_tab) = 'open', 'tab stays open';

  -- Lost-response re-tap: same id, true no-op.
  v_got := pay_tab_items(v_tab, pg_temp.tab_sale(v_s1, now() - interval '30 minutes', 3), v_line);
  assert v_got = v_s1, 'retry returns the same id';
  assert (select qty from tab_items where id = '00000000-0000-4000-8000-000000000601') = 1, 'retry did not decrement again';
  assert (select count(*) from sales where tab_id = v_tab) = 1, 'one sale';

  -- Over-draw refused.
  begin
    perform pay_tab_items(v_tab, pg_temp.tab_sale(v_s2, now(), 9),
      jsonb_build_array(v_line->0 || '{"qty": 5}'::jsonb));
    raise exception 'NO_RAISE';
  exception when others then
    assert sqlerrm = 'Paying more than is on the tab.', sqlerrm;
  end;

  -- Pay the rest: the tab closes on its last split.
  v_got := pay_tab_items(v_tab, pg_temp.tab_sale(v_s2, now() - interval '10 minutes', 8), pg_temp.tab_lines(v_tab));
  assert (select status from tabs where id = v_tab) = 'closed', 'closed on the last split';
  assert (select sale_id from tabs where id = v_tab) = v_s2, 'last split is tabs.sale_id';
  assert (select count(*) from tab_items where tab_id = v_tab) = 0, 'no items left';

  -- Reopen rebuilds the fully-split tab from the superseded sale, units marked served.
  perform reopen_tab(v_tab);
  assert (select count(*) from tab_items where tab_id = v_tab) = 2, 'rebuilt from the last sale';
  assert (select bool_and(delivered_qty = qty) from tab_items where tab_id = v_tab), 'restored units are served';
end $$;
-- The superseded split id, retried: falls through to record_sale's verdict.
select pg_temp.raises(
  $q$ select pay_tab_items('00000000-0000-4000-8000-000000000600',
        pg_temp.tab_sale('00000000-0000-4000-8000-000000000602', now(), 8),
        pg_temp.tab_lines('00000000-0000-4000-8000-000000000600')) $q$,
  'SALE_SUPERSEDED');

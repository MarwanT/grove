-- checkout_tab with a stale (tab_item_id, qty) set raises TAB_CHANGED; the tab stays open.
select pg_temp.tab('00000000-0000-4000-8000-000000000500');
-- Stale lines: one of the two items with the old qty.
select pg_temp.raises(
  $q$ select checkout_tab('00000000-0000-4000-8000-000000000500',
        pg_temp.tab_sale('00000000-0000-4000-8000-000000000501', now(), 11),
        (select jsonb_agg(l) from jsonb_array_elements(pg_temp.tab_lines('00000000-0000-4000-8000-000000000500')) l
          where l->>'tab_item_id' = '00000000-0000-4000-8000-000000000501')) $q$,
  'TAB_CHANGED');
-- Right ids, wrong qty.
select pg_temp.raises(
  $q$ select checkout_tab('00000000-0000-4000-8000-000000000500',
        pg_temp.tab_sale('00000000-0000-4000-8000-000000000501', now(), 11),
        (select jsonb_agg(l || '{"qty": 9}'::jsonb) from jsonb_array_elements(pg_temp.tab_lines('00000000-0000-4000-8000-000000000500')) l)) $q$,
  'TAB_CHANGED');
-- Lines without tab_item_id (a pre-change queue) fail the guard deliberately.
select pg_temp.raises(
  $q$ select checkout_tab('00000000-0000-4000-8000-000000000500',
        pg_temp.tab_sale('00000000-0000-4000-8000-000000000501', now(), 11),
        (select jsonb_agg(l - 'tab_item_id') from jsonb_array_elements(pg_temp.tab_lines('00000000-0000-4000-8000-000000000500')) l)) $q$,
  'TAB_CHANGED');
do $$ begin
  assert (select status from tabs where id = '00000000-0000-4000-8000-000000000500') = 'open', 'tab open';
  assert (select count(*) from sales where id = '00000000-0000-4000-8000-000000000501') = 0, 'no sale posted';
  -- The exact current set passes.
  perform checkout_tab('00000000-0000-4000-8000-000000000500',
    pg_temp.tab_sale('00000000-0000-4000-8000-000000000501', now(), 11),
    pg_temp.tab_lines('00000000-0000-4000-8000-000000000500'));
  assert (select status from tabs where id = '00000000-0000-4000-8000-000000000500') = 'closed', 'closed with the live set';
end $$;

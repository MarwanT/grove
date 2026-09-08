-- checkout → reopen → replay the same id: SALE_SUPERSEDED, verdict 'superseded'.
do $$
declare v_tab uuid := '00000000-0000-4000-8000-000000000400'; v_sale uuid := '00000000-0000-4000-8000-000000000401'; v_got uuid;
begin
  perform pg_temp.tab(v_tab);
  v_got := checkout_tab(v_tab, pg_temp.tab_sale(v_sale, now() - interval '1 hour', 11), pg_temp.tab_lines(v_tab));
  assert v_got = v_sale, 'checkout returns the sale id';
  assert (select status from tabs where id = v_tab) = 'closed', 'tab closed';
  assert (select channel from sales where id = v_sale) = 'tab', 'channel stamped tab';
  assert (select tab_id from sales where id = v_sale) = v_tab, 'tab_id stamped';
  assert (select count(*) from ledger_entries where sale_id = v_sale) = 1, 'revenue posted';

  perform reopen_tab(v_tab);
  assert (select status from tabs where id = v_tab) = 'open', 'tab reopened';
  assert (select superseded_at from sales where id = v_sale) is not null, 'sale superseded';
  assert (select count(*) from ledger_entries where sale_id = v_sale) = 0, 'revenue reversed';
  assert (select count(*) from tab_items where tab_id = v_tab) = 2, 'a normal checkout keeps its items (no rebuild)';
  assert acorn_pos_sale_replay_verdict(v_sale) = 'superseded', 'verdict: superseded';
end $$;
select pg_temp.raises(
  $q$ select record_sale('{"id":"00000000-0000-4000-8000-000000000401","currency":"usd","total_usd":11}'::jsonb, '[]'::jsonb) $q$,
  'SALE_SUPERSEDED');
-- A drain-retried checkout with the dead id: refused, the tab stays open.
select pg_temp.raises(
  $q$ select checkout_tab('00000000-0000-4000-8000-000000000400',
        pg_temp.tab_sale('00000000-0000-4000-8000-000000000401', now(), 11),
        pg_temp.tab_lines('00000000-0000-4000-8000-000000000400')) $q$,
  'SALE_SUPERSEDED');
do $$ begin
  assert (select status from tabs where id = '00000000-0000-4000-8000-000000000400') = 'open', 'tab still open after the refused retry';
end $$;

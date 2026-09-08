-- The same client-minted id twice: one sale, one revenue row, the second call returns the id.
do $$
declare v1 uuid; v2 uuid; v_id uuid := '00000000-0000-4000-8000-000000000301';
begin
  v1 := pg_temp.sale(v_id, now() - interval '2 hours', 10, 'quick', null, 'usd', null, 1);
  v2 := pg_temp.sale(v_id, now() - interval '2 hours', 999);   -- a replay with a different body still posts nothing
  assert v1 = v_id and v2 = v_id, 'both calls return the id';
  assert (select count(*) from sales where id = v_id) = 1, 'one sales row';
  assert (select total_usd from sales where id = v_id) = 10, 'the first body won';
  assert (select count(*) from sale_lines where sale_id = v_id) = 1, 'one line';
  assert (select count(*) from ledger_entries where sale_id = v_id and category = 'sale_revenue') = 1, 'one revenue row';
  assert (select count(*) from ledger_entries where sale_id = v_id and category = 'tip') = 1, 'one tip row';
  assert acorn_pos_sale_replay_verdict(v_id) = 'replay', 'verdict: replay';
  assert acorn_pos_sale_replay_verdict('00000000-0000-4000-8000-000000000399') = 'none', 'verdict: none';
  -- Ledger rows carry the sale's business date.
  assert (select bool_and(le.business_date = s.business_date) from ledger_entries le join sales s on s.id = le.sale_id where s.id = v_id),
    'ledger rows copy the sale business_date';
end $$;

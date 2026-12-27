-- With a cash step every LBP leg is recorded to the nearest multiple, so a drawer of notes
-- balances without a note; the default step of 1 changes nothing.
-- Bite: revert 20261227000001's record_sale or amend_sale_tip and the assertions fail.
select pg_temp.mode('calendar');
do $$ begin
  assert (select lbp_cash_step from acorn_pos_settings where id = 1) = 1, 'the default is whole pounds';
end $$;
select pg_temp.sale('00000000-0000-4000-8000-00000000f101', pg_temp.lt('2026-03-05 12:00'), 1.11, 'quick', null, 'lbp', 90000, 0, 99900);
do $$ begin
  assert (select expected_lbp from day_expected('2026-03-05')) = 99900, 'step 1 leaves the amount alone';
end $$;

update acorn_pos_settings set lbp_cash_step = 1000 where id = 1;
do $$ begin
  assert (select expected_lbp from day_expected('2026-03-05')) = 99900, 'a recorded row is not restated';
end $$;
select pg_temp.sale('00000000-0000-4000-8000-00000000f102', pg_temp.lt('2026-03-06 12:00'), 1.11, 'quick', null, 'lbp', 90000, 0, 99900);      -- up: 100,000
select pg_temp.sale('00000000-0000-4000-8000-00000000f103', pg_temp.lt('2026-03-06 12:05'), 0.56, 'quick', null, 'lbp', 90000, 0, 50400);      -- down: 50,000
select pg_temp.sale('00000000-0000-4000-8000-00000000f104', pg_temp.lt('2026-03-06 12:10'), 10, 'quick', null, 'lbp', 89950, 0.25, 899500);    -- half up: 900,000 + tip 22,000
select pg_temp.sale('00000000-0000-4000-8000-00000000f105', pg_temp.lt('2026-03-06 12:15'), 1.11, 'quick', null, 'lbp', 90000);                -- a rate, no native amount
select pg_temp.sale('00000000-0000-4000-8000-00000000f106', pg_temp.lt('2026-03-06 12:20'), 1.11);                                             -- USD
do $$ begin
  assert (select amount_original from ledger_entries where sale_id = '00000000-0000-4000-8000-00000000f102') = 100000, 'rounds up';
  assert (select amount_original from ledger_entries where sale_id = '00000000-0000-4000-8000-00000000f103') = 50000, 'rounds down';
  assert (select amount_original from ledger_entries where sale_id = '00000000-0000-4000-8000-00000000f104' and category = 'sale_revenue') = 900000, 'half rounds up';
  assert (select amount_original from ledger_entries where sale_id = '00000000-0000-4000-8000-00000000f104' and category = 'tip') = 22000, 'tip rounds on its own';
  assert (select amount_original from ledger_entries where sale_id = '00000000-0000-4000-8000-00000000f105') = 100000, 'a rate-only sale is rounded too';
  assert (select amount_usd from ledger_entries where sale_id = '00000000-0000-4000-8000-00000000f102') = 1.11, 'USD revenue does not move';
  assert (select amount_original from ledger_entries where sale_id = '00000000-0000-4000-8000-00000000f106') is null, 'a USD sale is untouched';
end $$;
select amend_sale_tip('00000000-0000-4000-8000-00000000f104', 0.75);   -- 67,462.5 -> 67,000
do $$ begin
  assert (select amount_original from ledger_entries where sale_id = '00000000-0000-4000-8000-00000000f104' and category = 'tip') = 67000, 'amended tip rounded';
end $$;

-- the point of it: a count in 1,000-LL notes closes without a note, and a short one does not
select pg_temp.raises($q$ select close_day('2026-03-06', 1.11, 1216000, 90000) $q$, '%variance_needs_note%');
select close_day('2026-03-06', 1.11, 1217000, 90000);
do $$ begin
  assert (select variance_usd = 0 and variance_lbp = 0 from day_closes where business_date = '2026-03-06'), 'balanced';
end $$;
select pg_temp.raises($q$ update acorn_pos_settings set lbp_cash_step = 0 where id = 1 $q$, '%lbp_cash_step%');

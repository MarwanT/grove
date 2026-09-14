-- Every LBP native amount the SQL writes or reads is a whole number of pounds, whatever
-- the rate. Bite: revert 20260915000001 (or drop one round()) and the assertions fail.
select pg_temp.mode('calendar');
-- a tip at a non-round rate: 0.25 × 89,950 = 22,487.5 → 22,488
select pg_temp.sale('00000000-0000-4000-8000-00000000e101', pg_temp.lt('2026-03-05 12:00'), 10, 'quick', null, 'lbp', 89950, 0.25, 899500);
-- a host path that sends a fractional native amount
select pg_temp.sale('00000000-0000-4000-8000-00000000e102', pg_temp.lt('2026-03-05 12:10'), 1.11, 'quick', null, 'lbp', 90000, 0, 99900.00000000001);
do $$ begin
  assert (select amount_original from ledger_entries where sale_id = '00000000-0000-4000-8000-00000000e101' and category = 'tip') = 22488, 'tip row rounded';
  assert (select amount_original from ledger_entries where sale_id = '00000000-0000-4000-8000-00000000e102' and category = 'sale_revenue') = 99900, 'revenue row rounded';
  assert (select expected_lbp from day_expected('2026-03-05')) = 899500 + 22488 + 99900, 'expected LBP is whole';
  assert (select expected_lbp from day_expected('2026-03-05')) = trunc((select expected_lbp from day_expected('2026-03-05'))), 'no fraction';
end $$;
-- amend_sale_tip rebuilds the tip row rounded too
select amend_sale_tip('00000000-0000-4000-8000-00000000e101', 0.75);   -- 67,462.5 → 67,463
do $$ begin
  assert (select amount_original from ledger_entries where sale_id = '00000000-0000-4000-8000-00000000e101' and category = 'tip') = 67463, 'amended tip rounded';
end $$;
-- a pre-existing fractional row (written before this migration) still reads whole
update ledger_entries set amount_original = 12345.6 where sale_id = '00000000-0000-4000-8000-00000000e102' and category = 'sale_revenue';
do $$ begin
  assert (select expected_lbp from day_expected('2026-03-05')) = 899500 + 67463 + 12346, 'legacy fraction rounded on read';
end $$;

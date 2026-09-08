-- Each currency reconciles in its own units; LBP needs a rate; a variance needs a note.
select pg_temp.sale('00000000-0000-4000-8000-000000000801', pg_temp.lt('2026-03-10 12:00'), 10);
select pg_temp.sale('00000000-0000-4000-8000-000000000802', pg_temp.lt('2026-03-10 13:00'), 5, 'quick', null, 'lbp', 90000, 0, 450000);
do $$ begin
  assert (select expected_usd from day_expected('2026-03-10')) = 10, 'USD expected';
  assert (select expected_lbp from day_expected('2026-03-10')) = 450000, 'LBP expected in native units (amount_original)';
end $$;
select pg_temp.raises($q$ select close_day('2026-03-10', 10, 450000) $q$, 'A USD/LBP rate is required%');
select pg_temp.raises($q$ select close_day('2026-03-10', 10, 400000, 90000) $q$, '%variance_needs_note%');   -- LBP short, no note
select pg_temp.raises($q$ select close_day('2026-03-10', 0, 450000, 90000) $q$, '%variance_needs_note%');   -- USD short, LBP balanced
select close_day('2026-03-10', 10, 450000, 90000);   -- balanced in both: no note needed
do $$ begin
  assert (select count(*) from ledger_entries where category = 'cash_variance' and business_date = '2026-03-10') = 0, 'balanced posts no variance row';
end $$;
delete from day_closes where business_date = '2026-03-10';
select close_day('2026-03-10', 10, 360000, 90000, 'short one note');
do $$ declare r record; begin
  select * into r from day_closes where business_date = '2026-03-10';
  assert r.variance_usd = 0 and r.variance_lbp = -90000, 'per-currency variance';
  select * into r from ledger_entries where category = 'cash_variance' and business_date = '2026-03-10';
  assert r.direction = 'out' and r.amount_usd = 1, 'LBP variance expressed in USD at the rate';
  assert r.occurred_at = acorn_pos_day_end('2026-03-10'), 'variance row sits at day end';
  assert r.business_date = '2026-03-10', 'variance row carries the date';
end $$;

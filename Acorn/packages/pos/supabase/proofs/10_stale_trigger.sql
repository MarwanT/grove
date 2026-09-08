-- A sale after a close stales it; a date move stales both days; a variance row never stales.
select close_day('2026-05-10', 0, 0);
select close_day('2026-05-11', 0, 0);
update day_closes set closed_at = pg_temp.lt('2026-05-11 23:30') where business_date = '2026-05-10';   -- a late close, before the 05-11 one
update day_closes set closed_at = pg_temp.lt('2026-05-11 23:45') where business_date = '2026-05-11';
do $$ begin
  assert (select stale_at from day_closes where business_date = '2026-05-10') is null, 'the variance-free close is not stale';
  perform pg_temp.sale('00000000-0000-4000-8000-000000001001', pg_temp.lt('2026-05-10 22:00'), 10);   -- rung after the close (calendar mode → 05-10)
  assert (select stale_at from day_closes where business_date = '2026-05-10') is not null, 'a late sale stales its day';
  update day_closes set stale_at = null;
  perform amend_sale_date('00000000-0000-4000-8000-000000001001', pg_temp.lt('2026-05-11 10:00'));
  assert (select business_date from sales where id = '00000000-0000-4000-8000-000000001001') = '2026-05-11', 'sale moved';
  assert (select bool_and(business_date = '2026-05-11') from ledger_entries where sale_id = '00000000-0000-4000-8000-000000001001'), 'ledger rows moved';
  assert (select stale_at from day_closes where business_date = '2026-05-10') is not null, 'origin day stale';
  assert (select stale_at from day_closes where business_date = '2026-05-11') is not null, 'destination day stale';
  update day_closes set stale_at = null;
  insert into ledger_entries (occurred_at, business_date, direction, category, amount_usd)
    values (acorn_pos_day_end('2026-05-10'), '2026-05-10', 'out', 'cash_variance', 1);
  assert (select stale_at from day_closes where business_date = '2026-05-10') is null, 'cash_variance never stales';
  -- A reopen reverses revenue: that stales too.
  perform pg_temp.tab('00000000-0000-4000-8000-000000001000', pg_temp.lt('2026-05-11 12:00'));
  perform checkout_tab('00000000-0000-4000-8000-000000001000',
    pg_temp.tab_sale('00000000-0000-4000-8000-000000001002', pg_temp.lt('2026-05-11 12:30'), 11),
    pg_temp.tab_lines('00000000-0000-4000-8000-000000001000'));
  update day_closes set stale_at = null;
  perform reopen_tab('00000000-0000-4000-8000-000000001000');
  assert (select stale_at from day_closes where business_date = '2026-05-11') is not null, 'a reopen stales the day';
end $$;

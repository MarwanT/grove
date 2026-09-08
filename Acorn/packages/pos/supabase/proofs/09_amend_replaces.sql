-- Two amends leave one variance row; closed_at untouched, amended_at set, flags cleared.
select pg_temp.sale('00000000-0000-4000-8000-000000000901', pg_temp.lt('2026-04-10 12:00'), 10);
select close_day('2026-04-10', 8, 0, null, 'two short');
update day_closes set closed_at = pg_temp.lt('2026-04-10 23:00'), reviewed_at = now(), stale_at = now() where business_date = '2026-04-10';
do $$
declare v_id uuid; r record;
begin
  select id into v_id from day_closes where business_date = '2026-04-10';
  perform amend_day_close(v_id, 9, 0, null, 'one short');
  perform amend_day_close(v_id, 7, 0, null, 'three short');
  select * into r from day_closes where id = v_id;
  assert r.counted_usd = 7 and r.variance_usd = -3, 'last amend wins';
  assert r.closed_at = pg_temp.lt('2026-04-10 23:00'), 'closed_at is the FIRST close instant';
  assert r.amended_at is not null, 'amended_at stamped';
  assert r.reviewed_at is null and r.reviewed_by is null, 'sign-off cleared';
  assert r.stale_at is null, 'staleness cleared (expected re-read)';
  assert (select count(*) from ledger_entries where category = 'cash_variance' and business_date = '2026-04-10') = 1, 'exactly one variance row';
  assert (select amount_usd from ledger_entries where category = 'cash_variance' and business_date = '2026-04-10') = 3, 'the replaced amount';
end $$;

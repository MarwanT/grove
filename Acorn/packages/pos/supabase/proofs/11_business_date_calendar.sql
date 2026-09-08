-- Calendar mode: the local calendar date, DST included; the open-day state is never written.
select pg_temp.mode('calendar');
do $$ begin
  assert acorn_pos_business_date('2026-03-28T22:30:00Z') = '2026-03-29', 'spring DST (Beirut +2 → 00:30 on 03-29)';
  -- Lebanon's DST ends 2026-10-25 00:00 EEST → clocks fall back to 23:00 EET, so 21:30Z is
  -- still 23:30 on 10-24 and the day's true start is 22:00Z (the calendar test agrees).
  assert acorn_pos_business_date('2026-10-24T21:30:00Z') = '2026-10-24', 'autumn DST: 21:30Z is 23:30 local on 10-24';
  assert acorn_pos_business_date('2026-10-24T22:30:00Z') = '2026-10-25', 'autumn DST: 22:30Z is 00:30 local on 10-25';
  assert acorn_pos_business_date('2026-07-01T20:59:59Z') = '2026-07-01', 'summer: 23:59:59 local';
  assert acorn_pos_business_date('2026-07-01T21:00:00Z') = '2026-07-02', 'summer: 00:00 local';
  assert acorn_pos_local_date('2026-01-01T21:59:59Z') = '2026-01-01', 'winter: 23:59:59 local';
  assert acorn_pos_day_end('2026-07-01') = '2026-07-01T20:59:00Z', 'day end is 23:59 local';
  perform pg_temp.closed('2026-06-01', pg_temp.lt('2026-06-02 03:00'));
  assert acorn_pos_business_date(pg_temp.lt('2026-06-02 00:30')) = '2026-06-02', 'calendar mode ignores closes';
  perform pg_temp.sale('00000000-0000-4000-8000-000000001101', pg_temp.lt('2026-06-02 00:30'), 10);
  assert (select business_date from sales where id = '00000000-0000-4000-8000-000000001101') = '2026-06-02', 'stamped local date';
  assert pg_temp.open_day() is null, 'open_business_date never written in calendar mode';
  perform pg_temp.tab('00000000-0000-4000-8000-000000001100', pg_temp.lt('2026-06-02 23:50'));
  assert (select business_date from tabs where id = '00000000-0000-4000-8000-000000001100') = '2026-06-02', 'tabs stamped from opened_at';
  assert pg_temp.open_day() is null, 'still never written';
end $$;
-- The settings row is load-bearing: no silent fallback.
delete from acorn_pos_settings;
select pg_temp.raises($q$ select acorn_pos_business_date(now()) $q$, 'ACORN_POS_SETTINGS_MISSING');
select pg_temp.raises($q$ select acorn_pos_local_date(now()) $q$, 'ACORN_POS_SETTINGS_MISSING');
select pg_temp.raises(
  $q$ select record_sale('{"id":"00000000-0000-4000-8000-000000001102","currency":"usd","total_usd":1}'::jsonb, '[]'::jsonb) $q$,
  'ACORN_POS_SETTINGS_MISSING');
select pg_temp.raises($q$ select close_day('2026-06-01', 0, 0) $q$, 'ACORN_POS_SETTINGS_MISSING');

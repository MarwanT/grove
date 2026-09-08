-- close_day's guards in both modes. D is a past date so the future rule is not tripped.
select pg_temp.mode('calendar');
select pg_temp.tab('00000000-0000-4000-8000-000000000700', pg_temp.lt('2026-01-10 20:00'));   -- open tab on D
select pg_temp.raises($q$ select close_day('2026-01-10', 0, 0) $q$, 'Resolve 1 open tab(s)%');
select pg_temp.raises($q$ select close_day('2026-01-11', 0, 0) $q$, 'Resolve 1 open tab(s)%');   -- D+1: the tab is from "this day or earlier"
select close_day('2026-01-09', 0, 0);                                                            -- D−1: the tab cannot have contributed
update day_closes set closed_at = pg_temp.lt('2026-01-10 01:00') where business_date = '2026-01-09';
select pg_temp.raises($q$ select close_day(acorn_pos_local_date(now()) + 1, 0, 0) $q$, 'Cannot close a future date');
update tabs set status = 'void' where id = '00000000-0000-4000-8000-000000000700';
select close_day('2026-01-10', 0, 0);   -- a date with no activity closes with zeroes
update day_closes set closed_at = pg_temp.lt('2026-01-11 01:00') where business_date = '2026-01-10';
select pg_temp.raises($q$ select close_day('2026-01-10', 0, 0) $q$, '%duplicate key%');   -- one close per date

-- Explicit mode: an earlier open day must be closed first; closing it clears the state.
select pg_temp.mode('explicit');
select pg_temp.sale('00000000-0000-4000-8000-000000000701', pg_temp.lt('2026-02-10 20:00'), 10);
do $$ begin assert pg_temp.open_day() = '2026-02-10', 'the sale opened 02-10'; end $$;
select pg_temp.raises($q$ select close_day('2026-02-11', 0, 0) $q$, 'Close 2026-02-10 first%');
select pg_temp.raises($q$ select close_day(acorn_pos_local_date(now()) + 1, 0, 0) $q$, 'Cannot close a future date');
select close_day('2026-02-10', 10, 0);
update day_closes set closed_at = pg_temp.lt('2026-02-11 01:00') where business_date = '2026-02-10';
do $$ begin
  assert pg_temp.open_day() is null, 'closing the open day clears it';
  assert (select expected_usd from day_closes where business_date = '2026-02-10') = 10, 'expected read from the ledger by business_date';
  assert (select closed_by from day_closes where business_date = '2026-02-10') is null, 'closed_by null when neither param nor auth.uid()';
end $$;
select close_day('2026-02-11', 0, 0);   -- now allowed

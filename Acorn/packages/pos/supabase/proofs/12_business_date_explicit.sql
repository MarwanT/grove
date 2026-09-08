-- Explicit mode: the day stays open until it is closed. Every case in Stage 1 plan §7.
-- D = 2026-01-10 (winter, Beirut +2). Closes are inserted with explicit closed_at to
-- simulate real time; the clock itself is not moved.
select pg_temp.mode('explicit');
do $$
declare v_c uuid;
begin
  -- Nothing open, no closes: the local date. The first sale opens the day.
  assert acorn_pos_business_date(pg_temp.lt('2026-01-10 20:00')) = '2026-01-10', 'first sale: local date';
  perform pg_temp.sale('00000000-0000-4000-8000-000000001201', pg_temp.lt('2026-01-10 20:00'), 10);
  assert pg_temp.open_day() = '2026-01-10', 'the first stamp opened 01-10';

  -- 00:30 the next morning, day not closed: still 01-10 (rule 2, the open day).
  assert acorn_pos_business_date(pg_temp.lt('2026-01-11 00:30')) = '2026-01-10', '00:30 sale before the close → previous day';
  perform pg_temp.sale('00000000-0000-4000-8000-000000001202', pg_temp.lt('2026-01-11 00:30'), 5);
  assert (select business_date from sales where id = '00000000-0000-4000-8000-000000001202') = '2026-01-10', 'stamped 01-10';

  -- A tab opened at 23:50 belongs to the open day and blocks its close.
  perform pg_temp.tab('00000000-0000-4000-8000-000000001200', pg_temp.lt('2026-01-10 23:50'));
  assert (select business_date from tabs where id = '00000000-0000-4000-8000-000000001200') = '2026-01-10', 'tab on the open day';
  perform pg_temp.raises($q$ select close_day('2026-01-10', 15, 0) $q$, 'Resolve 1 open tab(s)%');
  -- Its checkout at 01:00 lands on 01-10 too.
  perform checkout_tab('00000000-0000-4000-8000-000000001200',
    pg_temp.tab_sale('00000000-0000-4000-8000-000000001203', pg_temp.lt('2026-01-11 01:00'), 11),
    pg_temp.tab_lines('00000000-0000-4000-8000-000000001200'));
  assert (select business_date from sales where id = '00000000-0000-4000-8000-000000001203') = '2026-01-10', 'checkout on the open day';

  -- Close 01-10 (real close at 01-11 01:30). Expected = 10 + 5 + 11.
  v_c := close_day('2026-01-10', 26, 0);
  update day_closes set closed_at = pg_temp.lt('2026-01-11 01:30') where id = v_c;
  assert pg_temp.open_day() is null, 'closing cleared the open day';

  -- Sale after the close: the new local day (rule 1 does not apply: closed_at < p_at).
  assert acorn_pos_business_date(pg_temp.lt('2026-01-11 02:00')) = '2026-01-11', 'after the close → new day';

  -- The late drain: rung at 00:45 (before the close), recorded now, after it → 01-10,
  -- and the close is stale-flagged (rule 1, the closed interval).
  assert acorn_pos_business_date(pg_temp.lt('2026-01-11 00:45')) = '2026-01-10', 'late drain → the closed day';
  perform pg_temp.sale('00000000-0000-4000-8000-000000001204', pg_temp.lt('2026-01-11 00:45'), 3);
  assert (select business_date from sales where id = '00000000-0000-4000-8000-000000001204') = '2026-01-10', 'late drain stamped 01-10';
  assert (select stale_at from day_closes where id = v_c) is not null, 'the late drain stale-flagged the close';
  assert pg_temp.open_day() is null, 'a sale on a closed day does not reopen it';

  -- Same-date sale after a same-date close (an early close at 18:00 on 01-12, sale at 20:00).
  perform pg_temp.closed('2026-01-12', pg_temp.lt('2026-01-12 18:00'));
  assert acorn_pos_business_date(pg_temp.lt('2026-01-12 20:00')) = '2026-01-12', 'same date after its close → that date';
  perform pg_temp.sale('00000000-0000-4000-8000-000000001205', pg_temp.lt('2026-01-12 20:00'), 4);
  assert (select stale_at from day_closes where business_date = '2026-01-12') is not null, 'stale-flagged';
  assert pg_temp.open_day() is null, 'and 01-12 is not reopened (it cannot be closed twice)';
  assert acorn_pos_business_date(pg_temp.lt('2026-01-13 00:30')) = '2026-01-13', 'the next morning is a new day after an early close';

  -- Forgotten close spanning two days: everything on the open day; closing the later
  -- date is refused until the open one is closed; the gap day closes with zeroes.
  perform pg_temp.sale('00000000-0000-4000-8000-000000001206', pg_temp.lt('2026-01-20 20:00'), 10);
  assert pg_temp.open_day() = '2026-01-20', '01-20 open';
  perform pg_temp.sale('00000000-0000-4000-8000-000000001207', pg_temp.lt('2026-01-21 14:00'), 10);
  assert (select business_date from sales where id = '00000000-0000-4000-8000-000000001207') = '2026-01-20', 'next-day trade on the forgotten day';
  perform pg_temp.raises($q$ select close_day('2026-01-21', 0, 0) $q$, 'Close 2026-01-20 first%');
  v_c := close_day('2026-01-20', 20, 0);
  update day_closes set closed_at = pg_temp.lt('2026-01-21 18:00') where id = v_c;
  assert pg_temp.open_day() is null, 'cleared';
  perform close_day('2026-01-21', 0, 0);   -- nothing was filed on 01-21: zeroes
  update day_closes set closed_at = pg_temp.lt('2026-01-21 18:01') where business_date = '2026-01-21';
  assert (select expected_usd from day_closes where business_date = '2026-01-21') = 0, 'gap day closes with zeroes';

  -- A backdated new sale: the given date, the open day untouched.
  perform pg_temp.sale('00000000-0000-4000-8000-000000001208', pg_temp.lt('2026-01-25 12:00'), 10);
  assert pg_temp.open_day() = '2026-01-25', '01-25 open';
  perform pg_temp.sale('00000000-0000-4000-8000-000000001209', pg_temp.lt('2026-01-22 12:00'), 10, 'quick', '2026-01-22');
  assert (select business_date from sales where id = '00000000-0000-4000-8000-000000001209') = '2026-01-22', 'backdated sale keeps its date';
  assert pg_temp.open_day() = '2026-01-25', 'open day untouched by the backdated sale';
  assert (select bool_and(business_date = '2026-01-22') from ledger_entries where sale_id = '00000000-0000-4000-8000-000000001209'), 'its ledger rows too';

  -- amend_sale_date: the local date of the new instant.
  perform amend_sale_date('00000000-0000-4000-8000-000000001209', pg_temp.lt('2026-01-23 00:30'));
  assert (select business_date from sales where id = '00000000-0000-4000-8000-000000001209') = '2026-01-23', 'moved to the local date';

  -- Reopened tab re-checked-out: the day at re-checkout time.
  perform close_day('2026-01-25', 10, 0);   -- 1208 only: 1209 was backdated to 01-22
  update day_closes set closed_at = pg_temp.lt('2026-01-26 01:00') where business_date = '2026-01-25';
  perform pg_temp.tab('00000000-0000-4000-8000-000000001210', pg_temp.lt('2026-01-26 12:00'));
  perform checkout_tab('00000000-0000-4000-8000-000000001210',
    pg_temp.tab_sale('00000000-0000-4000-8000-000000001211', pg_temp.lt('2026-01-26 12:30'), 11),
    pg_temp.tab_lines('00000000-0000-4000-8000-000000001210'));
  assert pg_temp.open_day() = '2026-01-26', '01-26 open';
  perform reopen_tab('00000000-0000-4000-8000-000000001210');
  perform checkout_tab('00000000-0000-4000-8000-000000001210',
    pg_temp.tab_sale('00000000-0000-4000-8000-000000001212', pg_temp.lt('2026-01-27 00:20'), 11),
    pg_temp.tab_lines('00000000-0000-4000-8000-000000001210'));
  assert (select business_date from sales where id = '00000000-0000-4000-8000-000000001212') = '2026-01-26', 're-checkout at 00:20 on the still-open 01-26';

  -- sync_tab (the offline path) inserts through the same trigger.
  perform close_day('2026-01-26', 11, 0);   -- the superseded first checkout counts nothing
  update day_closes set closed_at = pg_temp.lt('2026-01-27 01:00') where business_date = '2026-01-26';
  perform sync_tab(jsonb_build_object('id', '00000000-0000-4000-8000-000000001220', 'label', 'S', 'opened_at', pg_temp.lt('2026-01-27 19:00')),
                   jsonb_build_array(jsonb_build_object('id', '00000000-0000-4000-8000-000000001221', 'product_id', '00000000-0000-4000-8000-000000000001', 'qty', 1)));
  assert (select business_date from tabs where id = '00000000-0000-4000-8000-000000001220') = '2026-01-27', 'synced tab stamped';
  assert pg_temp.open_day() = '2026-01-27', 'a synced tab opens the day';
  -- A re-sync of the same tab (the insert conflicts) leaves the stamp alone.
  perform sync_tab(jsonb_build_object('id', '00000000-0000-4000-8000-000000001220', 'label', 'S2', 'opened_at', pg_temp.lt('2026-01-27 19:00')), '[]'::jsonb);
  assert (select business_date from tabs where id = '00000000-0000-4000-8000-000000001220') = '2026-01-27', 'unchanged on re-sync';

  -- Gap days closed long after the fact were never open: closing 01-24 (no activity)
  -- at 15:00 on 01-28 must not capture a 13:00 sale drained at 16:00 the same day.
  -- Bite: drop the activity filter from acorn_pos_business_date and this fails.
  update tabs set status = 'void' where id = '00000000-0000-4000-8000-000000001220';   -- an open tab blocks its day's close
  perform close_day('2026-01-27', 0, 0);
  update day_closes set closed_at = pg_temp.lt('2026-01-28 01:00') where business_date = '2026-01-27';
  perform pg_temp.sale('00000000-0000-4000-8000-000000001230', pg_temp.lt('2026-01-28 10:00'), 10);
  assert pg_temp.open_day() = '2026-01-28', '01-28 open';
  perform pg_temp.closed('2026-01-24', pg_temp.lt('2026-01-28 15:00'));
  assert acorn_pos_business_date(pg_temp.lt('2026-01-28 13:00')) = '2026-01-28', 'a gap-day close does not capture the late drain';
  -- and with nothing open at all (the morning's first sale drained late), the same:
  -- 01-28 closed at 01:00, a gap day (01-30, no activity) closed at 15:00 on 01-31,
  -- a 01-31 13:00 sale drained at 16:00 → 01-31.
  perform close_day('2026-01-28', 10, 0);
  update day_closes set closed_at = pg_temp.lt('2026-01-29 01:00') where business_date = '2026-01-28';
  assert pg_temp.open_day() is null, 'nothing open';
  perform pg_temp.closed('2026-01-30', pg_temp.lt('2026-01-31 15:00'));
  assert acorn_pos_business_date(pg_temp.lt('2026-01-31 13:00')) = '2026-01-31', 'nothing open, gap close ignored → local date';
end $$;

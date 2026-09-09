-- Round 2 (reviewer B) — WRONG DAY.
-- The business-day cases proof 12 does not run: a close landing between a sale's tap and
-- its record, a tab straddling midnight, the forgotten-close recovery sequence, a direct
-- INSERT that bypasses record_sale, and calendar mode refusing to write the explicit state
-- under every one of them.

-- ── 1. Explicit: the close lands between the tap and the record ──────────────
-- 03-01 open; closed at 03-02 01:00. A checkout RUNG at 00:20 but recorded after the close
-- belongs to 03-01 (rule 2); one rung at 02:00, after the close, starts 03-02. The rule
-- keys on the sale's own instant, never on the moment the row happened to be written.
select pg_temp.mode('explicit');
do $$
declare v_c uuid;
begin
  perform pg_temp.sale('00000000-0000-4000-8000-00000000a001', pg_temp.lt('2026-03-01 20:00'), 10);
  assert pg_temp.open_day() = '2026-03-01', '03-01 opened';
  v_c := close_day('2026-03-01', 10, 0);
  update day_closes set closed_at = pg_temp.lt('2026-03-02 01:00') where id = v_c;
  assert pg_temp.open_day() is null, 'the close cleared the open day';

  -- The tab was opened at 23:50 on the open day and checked out at 00:20, before the close.
  perform pg_temp.tab('00000000-0000-4000-8000-00000000a010', pg_temp.lt('2026-03-01 23:50'));
  assert (select business_date from tabs where id = '00000000-0000-4000-8000-00000000a010') = '2026-03-01',
         'the tab belongs to the day that was open when it opened';
  perform checkout_tab('00000000-0000-4000-8000-00000000a010',
    pg_temp.tab_sale('00000000-0000-4000-8000-00000000a011', pg_temp.lt('2026-03-02 00:20'), 11),
    pg_temp.tab_lines('00000000-0000-4000-8000-00000000a010'));
  assert (select business_date from sales where id = '00000000-0000-4000-8000-00000000a011') = '2026-03-01',
         'rung before the close → the closed day';
  assert (select stale_at from day_closes where id = v_c) is not null, 'and the close is flagged for re-count';
  assert pg_temp.open_day() is null, 'a sale on a closed day never reopens it';

  -- One rung AFTER the close starts the new day and opens it.
  perform pg_temp.sale('00000000-0000-4000-8000-00000000a002', pg_temp.lt('2026-03-02 02:00'), 4);
  assert (select business_date from sales where id = '00000000-0000-4000-8000-00000000a002') = '2026-03-02',
         'rung after the close → the new local day';
  assert pg_temp.open_day() = '2026-03-02', 'which is now the open day';
end $$;

-- ── 2. A tab still open at the close is refused; voided, the close passes ────
select pg_temp.mode('explicit');
do $$
declare v_c uuid;
begin
  perform pg_temp.sale('00000000-0000-4000-8000-00000000b001', pg_temp.lt('2026-03-10 20:00'), 10);
  perform pg_temp.tab('00000000-0000-4000-8000-00000000b010', pg_temp.lt('2026-03-10 23:50'));
  -- 00:10 the next morning: the cashier tries to close 03-10 with the table still sitting.
  perform pg_temp.raises($q$ select close_day('2026-03-10', 10, 0) $q$, 'Resolve 1 open tab(s)%');
  assert (select count(*) from day_closes where business_date = '2026-03-10') = 0, 'nothing was written';
  update tabs set status = 'void' where id = '00000000-0000-4000-8000-00000000b010';
  v_c := close_day('2026-03-10', 10, 0);
  assert (select expected_usd from day_closes where id = v_c) = 10, 'the voided table contributes nothing';
  assert pg_temp.open_day() is null, 'the open day is cleared';

  -- ── 3. Forgotten close → close → the next sale lands on the right day ─────
  update day_closes set closed_at = pg_temp.lt('2026-03-11 00:10') where id = v_c;
  perform pg_temp.sale('00000000-0000-4000-8000-00000000b002', pg_temp.lt('2026-03-11 10:00'), 4);
  assert (select business_date from sales where id = '00000000-0000-4000-8000-00000000b002') = '2026-03-11',
         'the morning after an early close is its own day';
  assert pg_temp.open_day() = '2026-03-11', 'and it opens';
end $$;

-- ── 4. A direct INSERT into sales: null business_date vs a given one ─────────
-- record_sale is not the only writer (a host path, a data fix). The stamp trigger must
-- derive + open for a null, and must open NOTHING when the writer named the day.
select pg_temp.mode('explicit');
do $$
begin
  insert into sales (id, occurred_at, currency, total_usd)
    values ('00000000-0000-4000-8000-00000000c001', pg_temp.lt('2026-06-01 21:00'), 'usd', 5);
  assert (select business_date from sales where id = '00000000-0000-4000-8000-00000000c001') = '2026-06-01',
         'a bare insert is stamped by the trigger';
  assert pg_temp.open_day() = '2026-06-01', 'and opens the day';

  insert into sales (id, occurred_at, business_date, currency, total_usd)
    values ('00000000-0000-4000-8000-00000000c002', pg_temp.lt('2026-06-05 21:00'), '2026-06-05', 'usd', 5);
  assert (select business_date from sales where id = '00000000-0000-4000-8000-00000000c002') = '2026-06-05',
         'a writer that names the day keeps it';
  assert pg_temp.open_day() = '2026-06-01', 'and opens nothing — 06-01 is still the open day';

  -- occurred_at omitted entirely: the column default fills in before the trigger reads it.
  insert into sales (id, currency, total_usd) values ('00000000-0000-4000-8000-00000000c003', 'usd', 1);
  assert (select business_date from sales where id = '00000000-0000-4000-8000-00000000c003') = '2026-06-01',
         'and a defaulted occurred_at still resolves through the open day';
end $$;

-- ── 5. Calendar mode never writes the explicit state ─────────────────────────
-- Every writer above, replayed in calendar mode: the dates are the local calendar dates and
-- open_business_date stays null throughout. Bite: drop `and business_day_mode = 'explicit'`
-- from acorn_pos_stamp_business_date and the last assertion fails.
select pg_temp.mode('calendar');
do $$
declare v_c uuid;
begin
  perform pg_temp.sale('00000000-0000-4000-8000-00000000d001', pg_temp.lt('2026-07-01 20:00'), 10);
  assert pg_temp.open_day() is null, 'a sale opens nothing in calendar mode';
  perform pg_temp.sale('00000000-0000-4000-8000-00000000d002', pg_temp.lt('2026-07-02 00:30'), 10);
  assert (select business_date from sales where id = '00000000-0000-4000-8000-00000000d002') = '2026-07-02',
         'after midnight is the next calendar day, closed or not';

  perform pg_temp.tab('00000000-0000-4000-8000-00000000d010', pg_temp.lt('2026-07-01 23:50'));
  assert (select business_date from tabs where id = '00000000-0000-4000-8000-00000000d010') = '2026-07-01',
         'the tab keeps its own opening day';
  perform checkout_tab('00000000-0000-4000-8000-00000000d010',
    pg_temp.tab_sale('00000000-0000-4000-8000-00000000d011', pg_temp.lt('2026-07-02 01:00'), 11),
    pg_temp.tab_lines('00000000-0000-4000-8000-00000000d010'));
  assert (select business_date from sales where id = '00000000-0000-4000-8000-00000000d011') = '2026-07-02',
         'its checkout files on the day it was rung';

  v_c := close_day('2026-07-01', 10, 0);
  assert pg_temp.open_day() is null, 'close_day writes no state in calendar mode';
  update day_closes set closed_at = pg_temp.lt('2026-07-01 23:00') where id = v_c;
  -- a late drain of a 07-01 sale after 07-01's close: still 07-01 (its own calendar date)
  perform pg_temp.sale('00000000-0000-4000-8000-00000000d003', pg_temp.lt('2026-07-01 22:00'), 2);
  assert (select business_date from sales where id = '00000000-0000-4000-8000-00000000d003') = '2026-07-01',
         'the late drain keeps its calendar date';
  perform reopen_tab('00000000-0000-4000-8000-00000000d010');
  perform amend_sale_date('00000000-0000-4000-8000-00000000d002', pg_temp.lt('2026-07-03 12:00'));
  insert into sales (id, occurred_at, currency, total_usd)
    values ('00000000-0000-4000-8000-00000000d004', pg_temp.lt('2026-07-04 21:00'), 'usd', 1);
  assert pg_temp.open_day() is null,
         'after a close, a reopen, an amend and a bare insert, calendar mode STILL holds no open day';
end $$;

-- Round 2 (reviewer B) — STALE CLOSE.
-- The census: EVERY writer that can change a closed day's `sale_revenue`/`tip` rows must
-- flag that day's close, and amend_day_close must be the one repair — re-reading expected,
-- clearing the flag, and leaving exactly ONE cash_variance row behind however many times
-- it runs. The trigger is the enforcement point, so the test enumerates writers, not paths.

-- ── 1. The writer census against one closed day ──────────────────────────────
select pg_temp.mode('calendar');
do $$
declare v_c uuid; v_tab uuid := '00000000-0000-4000-8000-00000000e010';
begin
  -- 04-01 closes clean: one $10 quick sale and one $11 tab checkout.
  perform pg_temp.sale('00000000-0000-4000-8000-00000000e001', pg_temp.lt('2026-04-01 12:00'), 10);
  perform pg_temp.tab(v_tab, pg_temp.lt('2026-04-01 13:00'));
  perform checkout_tab(v_tab, pg_temp.tab_sale('00000000-0000-4000-8000-00000000e002', pg_temp.lt('2026-04-01 13:30'), 11),
                       pg_temp.tab_lines(v_tab));
  v_c := close_day('2026-04-01', 21, 0);
  update day_closes set closed_at = pg_temp.lt('2026-04-01 23:00') where id = v_c;
  assert (select expected_usd from day_closes where id = v_c) = 21, 'closed on 21';
  assert (select stale_at from day_closes where id = v_c) is null, 'and clean';

  -- (a) a LATE DRAIN of a sale rung before the close
  perform pg_temp.sale('00000000-0000-4000-8000-00000000e003', pg_temp.lt('2026-04-01 22:00'), 3);
  assert (select business_date from sales where id = '00000000-0000-4000-8000-00000000e003') = '2026-04-01',
         'the late drain files on 04-01';
  assert (select stale_at from day_closes where id = v_c) is not null, '(a) a late drain flags the close';
  perform amend_day_close(v_c, 24, 0, null, 'recount a');

  -- (b) record_sale with an EXPLICIT business_date onto the closed day (a backdate)
  perform pg_temp.sale('00000000-0000-4000-8000-00000000e004', pg_temp.lt('2026-04-03 10:00'), 6, 'quick', '2026-04-01');
  assert (select stale_at from day_closes where id = v_c) is not null, '(b) a backdated sale flags the close';
  perform amend_day_close(v_c, 30, 0, null, 'recount b');

  -- (c) amend_sale_tip on a sale that belongs to the closed day
  perform amend_sale_tip('00000000-0000-4000-8000-00000000e001', 2);
  assert (select business_date from ledger_entries where sale_id = '00000000-0000-4000-8000-00000000e001'
            and category = 'tip') = '2026-04-01', 'the tip row copies the SALE''s day';
  assert (select stale_at from day_closes where id = v_c) is not null, '(c) a tip amendment flags the close';
  perform amend_day_close(v_c, 32, 0, null, 'recount c');

  -- (d) reopen_tab reversing a checkout that the close counted
  perform reopen_tab(v_tab);
  assert (select stale_at from day_closes where id = v_c) is not null, '(d) a reopen flags the close';
  assert (select expected_usd from day_expected('2026-04-01')) = 21, 'expected fell by the reversed 11';
  perform amend_day_close(v_c, 21, 0, null, 'recount d');
  update tabs set status = 'void' where id = v_tab;

  -- (e) amend_sale_date moving a sale OUT of the closed day
  perform amend_sale_date('00000000-0000-4000-8000-00000000e004', pg_temp.lt('2026-04-05 12:00'));
  assert (select stale_at from day_closes where id = v_c) is not null, '(e) a date move out flags the origin';
  assert (select expected_usd from day_expected('2026-04-01')) = 15, 'and its money left the day';
  perform amend_day_close(v_c, 15, 0, null, 'recount e');

  -- (f) amend_sale_date moving a sale BACK IN
  perform amend_sale_date('00000000-0000-4000-8000-00000000e004', pg_temp.lt('2026-04-01 12:00'));
  assert (select stale_at from day_closes where id = v_c) is not null, '(f) a date move in flags the destination';
  assert (select expected_usd from day_expected('2026-04-01')) = 21, 'and its money came back';

  -- ── 2. amend_day_close: re-read, clear, ONE variance row, every time ───────
  perform amend_day_close(v_c, 25, 0, null, 'final recount');
  assert (select stale_at     from day_closes where id = v_c) is null,     'the amend cleared the flag';
  assert (select expected_usd from day_closes where id = v_c) = 21,        'expected was re-read';
  assert (select variance_usd from day_closes where id = v_c) = 4,         'the variance is the real one';
  assert (select amended_at   from day_closes where id = v_c) is not null, 'amended_at stamped';
  assert (select closed_at    from day_closes where id = v_c) = pg_temp.lt('2026-04-01 23:00'),
         'closed_at is NOT bumped — the business-day rule keys on the first close';
  assert (select count(*) from ledger_entries where category = 'cash_variance' and business_date = '2026-04-01') = 1,
         'exactly one variance row';
  assert (select amount_usd from ledger_entries where category = 'cash_variance' and business_date = '2026-04-01') = 4,
         'and it carries the current figure';
  assert (select stale_at from day_closes where id = v_c) is null,
         'posting the variance did not flag the close it belongs to';

  -- ── 3. A second amend after a NEW late sale ───────────────────────────────
  perform pg_temp.sale('00000000-0000-4000-8000-00000000e005', pg_temp.lt('2026-04-01 22:30'), 5);
  assert (select stale_at from day_closes where id = v_c) is not null, 'the new late sale re-flags the amended close';
  perform amend_day_close(v_c, 25, 0, null, 'second recount');
  assert (select expected_usd from day_closes where id = v_c) = 26, 'the second amend re-read expected again';
  assert (select variance_usd from day_closes where id = v_c) = -1, 'and the variance flipped sign';
  assert (select count(*) from ledger_entries where category = 'cash_variance' and business_date = '2026-04-01') = 1,
         'still exactly one variance row — replaced, never accumulated';
  assert (select direction from ledger_entries where category = 'cash_variance' and business_date = '2026-04-01') = 'out',
         'posted on the correct side';
  assert (select stale_at from day_closes where id = v_c) is null, 'and the close is clean again';
end $$;

-- ── 4. Only the days that actually changed are flagged ───────────────────────
-- A date move across two closed days flags BOTH and no third day. Bite: drop `v_old` from
-- mark_day_close_stale and the origin's assertion fails.
select pg_temp.mode('calendar');
do $$
declare v_c1 uuid; v_c2 uuid; v_c3 uuid;
begin
  perform pg_temp.sale('00000000-0000-4000-8000-00000000f001', pg_temp.lt('2026-05-01 12:00'), 10);
  perform pg_temp.sale('00000000-0000-4000-8000-00000000f002', pg_temp.lt('2026-05-02 12:00'), 20);
  perform pg_temp.sale('00000000-0000-4000-8000-00000000f003', pg_temp.lt('2026-05-03 12:00'), 30);
  v_c1 := close_day('2026-05-01', 10, 0);
  v_c2 := close_day('2026-05-02', 20, 0);
  v_c3 := close_day('2026-05-03', 30, 0);
  assert (select count(*) from day_closes where stale_at is not null
            and business_date in ('2026-05-01','2026-05-02','2026-05-03')) = 0, 'all three clean';

  perform amend_sale_date('00000000-0000-4000-8000-00000000f002', pg_temp.lt('2026-05-01 15:00'));
  assert (select stale_at from day_closes where id = v_c1) is not null, 'the destination is flagged';
  assert (select stale_at from day_closes where id = v_c2) is not null, 'the origin is flagged';
  assert (select stale_at from day_closes where id = v_c3) is null,     'the untouched day is NOT flagged';
  assert (select expected_usd from day_expected('2026-05-01')) = 30, 'the money moved';
  assert (select expected_usd from day_expected('2026-05-02')) = 0,   'and left';
end $$;

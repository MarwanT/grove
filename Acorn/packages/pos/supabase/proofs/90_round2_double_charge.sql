-- Round 2 (reviewer B) — DOUBLE CHARGE.
-- Every way a retry, a race or a reopen could book the same money twice. Each case is a
-- sequence a real caller can produce; the assertions count sales, sale_lines and ledger
-- rows, never just the returned id (a function can return the right id and still post).

-- ── 1. A checkout that waited out a PARTIAL split payment ────────────────────
-- Proof 05 covers a line set that lost a whole line (count differs). The harder shape is a
-- split that took PART of one line: the count is unchanged, so only the per-line qty
-- comparison can catch it. Bite: drop `or ti.qty <> (l->>'qty')::numeric` from
-- checkout_tab and the checkout below books the 2 espressos a second time.
select pg_temp.mode('calendar');
do $$
declare v_tab uuid := '00000000-0000-4000-8000-000000009001';
        v_stale jsonb;
begin
  perform pg_temp.tab(v_tab, pg_temp.lt('2026-02-10 12:00'));      -- 2 × Espresso @3, 1 × Cake @5
  v_stale := pg_temp.tab_lines(v_tab);                             -- the checkout's priced read

  -- A split payment takes ONE espresso while the checkout is being priced.
  perform pay_tab_items(v_tab, pg_temp.tab_sale('00000000-0000-4000-8000-000000009002', pg_temp.lt('2026-02-10 12:10'), 3),
    jsonb_build_array(jsonb_build_object('tab_item_id', '00000000-0000-4000-8000-000000009001',
      'product_id', '00000000-0000-4000-8000-000000000001', 'qty', 1, 'unit_price_usd', 3, 'unit_cost_usd', 1)));
  assert (select count(*) from tab_items where tab_id = v_tab) = 2, 'the line survives at qty 1 — the count is UNCHANGED';

  perform pg_temp.raises(
    format($q$ select checkout_tab(%L, %L::jsonb, %L::jsonb) $q$, v_tab,
           pg_temp.tab_sale('00000000-0000-4000-8000-000000009003', pg_temp.lt('2026-02-10 12:11'), 11), v_stale),
    'TAB_CHANGED');
  assert (select count(*) from sales where tab_id = v_tab) = 1, 'the refused checkout posted nothing';
  assert (select sum(total_usd) from sales where tab_id = v_tab) = 3, 'only the split was charged';
  assert (select status from tabs where id = v_tab) = 'open', 'and the tab is still open';

  -- Re-priced from a fresh read it goes through, once, for what is actually left.
  perform checkout_tab(v_tab, pg_temp.tab_sale('00000000-0000-4000-8000-000000009003', pg_temp.lt('2026-02-10 12:12'), 8),
                       pg_temp.tab_lines(v_tab));
  assert (select sum(total_usd) from sales where tab_id = v_tab and superseded_at is null) = 11,
         'the tab is charged 11 in total, not 14';
end $$;

-- ── 2. Retries around a reopen: the earlier split, the superseded split, the re-checkout ──
select pg_temp.mode('calendar');
do $$
declare v_tab uuid := '00000000-0000-4000-8000-000000009101';
        v_s1  uuid := '00000000-0000-4000-8000-000000009110';   -- first split (1 espresso)
        v_s2  uuid := '00000000-0000-4000-8000-000000009120';   -- the split that empties + closes
        v_s3  uuid := '00000000-0000-4000-8000-000000009130';   -- the re-checkout after the reopen
        v_l1 jsonb; v_got uuid;
begin
  perform pg_temp.tab(v_tab, pg_temp.lt('2026-02-11 12:00'));
  v_l1 := jsonb_build_array(jsonb_build_object('tab_item_id', '00000000-0000-4000-8000-000000009101',
    'product_id', '00000000-0000-4000-8000-000000000001', 'qty', 1, 'unit_price_usd', 3, 'unit_cost_usd', 1));
  perform pay_tab_items(v_tab, pg_temp.tab_sale(v_s1, pg_temp.lt('2026-02-11 12:05'), 3), v_l1);
  perform pay_tab_items(v_tab, pg_temp.tab_sale(v_s2, pg_temp.lt('2026-02-11 12:20'), 8), pg_temp.tab_lines(v_tab));
  assert (select status from tabs where id = v_tab) = 'closed', 'the last split closed it';

  perform reopen_tab(v_tab);

  -- (a) The EARLIER split is still live: its retry is a true no-op, not a fresh charge.
  v_got := pay_tab_items(v_tab, pg_temp.tab_sale(v_s1, pg_temp.lt('2026-02-11 12:05'), 3), v_l1);
  assert v_got = v_s1, 'the live split replays to its own id';
  assert (select count(*) from sales where id = v_s1) = 1, 'one row';
  assert (select count(*) from sale_lines where sale_id = v_s1) = 1, 'one line — the retry posted no second line';
  assert (select count(*) from ledger_entries where sale_id = v_s1 and category = 'sale_revenue') = 1,
         'and exactly one revenue row';

  -- (b) The SUPERSEDED split's retry raises rather than re-charging.
  perform pg_temp.raises(
    format($q$ select pay_tab_items(%L, %L::jsonb, %L::jsonb) $q$, v_tab,
           pg_temp.tab_sale(v_s2, pg_temp.lt('2026-02-11 12:20'), 8), pg_temp.tab_lines(v_tab)),
    'SALE_SUPERSEDED');

  -- (c) Re-checked-out with a fresh id, then the STALE checkout retry arrives: the
  --     idempotent branch hands back the NEW sale (the client's resolveClosedOutcome sees
  --     an id it did not mint and keeps its conflict notice) and posts nothing.
  perform checkout_tab(v_tab, pg_temp.tab_sale(v_s3, pg_temp.lt('2026-02-11 13:00'), 8), pg_temp.tab_lines(v_tab));
  v_got := checkout_tab(v_tab, pg_temp.tab_sale('00000000-0000-4000-8000-000000009140', pg_temp.lt('2026-02-11 13:01'), 8),
                        pg_temp.tab_lines(v_tab));
  assert v_got = v_s3, 'the idempotent branch returns the recorded sale, not the retry''s id';
  assert (select count(*) from sales where id = '00000000-0000-4000-8000-000000009140') = 0, 'the retry minted nothing';
  assert (select sum(total_usd) from sales where tab_id = v_tab and superseded_at is null) = 11,
         'the tab is charged 3 + 8 across the reopen — never 3 + 8 + 8';
end $$;

-- ── 3. A drained checkout replayed against a still-closed tab ────────────────
select pg_temp.mode('calendar');
do $$
declare v_tab uuid := '00000000-0000-4000-8000-000000009201';
        v_s   uuid := '00000000-0000-4000-8000-000000009202';
        v_lines jsonb; v_got uuid;
begin
  perform pg_temp.tab(v_tab, pg_temp.lt('2026-02-12 12:00'));
  v_lines := pg_temp.tab_lines(v_tab);
  perform checkout_tab(v_tab, pg_temp.tab_sale(v_s, pg_temp.lt('2026-02-12 12:30'), 11), v_lines);
  -- The response was lost; the drain sends the identical bytes twice more.
  v_got := checkout_tab(v_tab, pg_temp.tab_sale(v_s, pg_temp.lt('2026-02-12 12:30'), 11), v_lines);
  assert v_got = v_s, 'same id';
  v_got := checkout_tab(v_tab, pg_temp.tab_sale(v_s, pg_temp.lt('2026-02-12 12:30'), 11), v_lines);
  assert (select count(*) from sales      where tab_id  = v_tab) = 1, 'one sale after three sends';
  assert (select count(*) from sale_lines where sale_id = v_s)   = 2, 'two lines, not six';
  assert (select count(*) from ledger_entries where sale_id = v_s) = 1, 'one revenue row';
  assert (select expected_usd from day_expected('2026-02-12')) = 11, 'the drawer expects 11, once';
end $$;

-- ── 4. Two payments cannot over-draw the same line ───────────────────────────
-- The single-session half of the two-till race (the concurrent half is run by hand with
-- two psql sessions — pay_tab_items takes `for update` on the tab BEFORE reading qty, so
-- the second session blocks and then meets the post-commit state proved here).
select pg_temp.mode('calendar');
do $$
declare v_tab uuid := '00000000-0000-4000-8000-000000009301';
begin
  perform pg_temp.tab(v_tab, pg_temp.lt('2026-02-13 12:00'));
  perform pay_tab_items(v_tab, pg_temp.tab_sale('00000000-0000-4000-8000-000000009302', pg_temp.lt('2026-02-13 12:05'), 6),
    jsonb_build_array(jsonb_build_object('tab_item_id', '00000000-0000-4000-8000-000000009301',
      'product_id', '00000000-0000-4000-8000-000000000001', 'qty', 2, 'unit_price_usd', 3, 'unit_cost_usd', 1)));
  -- The second device's selection, built from a read taken before the first payment.
  perform pg_temp.raises(
    format($q$ select pay_tab_items(%L, %L::jsonb, %L::jsonb) $q$, v_tab,
      pg_temp.tab_sale('00000000-0000-4000-8000-000000009303', pg_temp.lt('2026-02-13 12:06'), 6),
      jsonb_build_array(jsonb_build_object('tab_item_id', '00000000-0000-4000-8000-000000009301',
        'product_id', '00000000-0000-4000-8000-000000000001', 'qty', 2, 'unit_price_usd', 3, 'unit_cost_usd', 1))),
    'An item is no longer on this tab%');
  assert (select sum(total_usd) from sales where tab_id = v_tab) = 6, 'charged once';
end $$;

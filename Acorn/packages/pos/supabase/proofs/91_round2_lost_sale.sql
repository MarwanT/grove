-- Round 2 (reviewer B) — LOST SALE.
-- The mirror image of proof 90: money that WAS taken quietly stopping to exist, or a
-- refusal reported as a success. Every assertion looks at the ledger, not the return value.

-- ── 1. record_sale itself never blesses a superseded id ──────────────────────
-- Proof 04 proves the verdict through checkout_tab. This is the bare function, which is
-- what a host's own path (Mallool's handover) calls: a replay whose sale was reversed must
-- RAISE, never return the id as though the money were still on the books.
select pg_temp.mode('calendar');
do $$
declare v_tab uuid := '00000000-0000-4000-8000-000000009401';
        v_s   uuid := '00000000-0000-4000-8000-000000009402';
begin
  perform pg_temp.tab(v_tab, pg_temp.lt('2026-02-14 12:00'));
  perform checkout_tab(v_tab, pg_temp.tab_sale(v_s, pg_temp.lt('2026-02-14 12:30'), 11), pg_temp.tab_lines(v_tab));
  perform reopen_tab(v_tab);
  assert acorn_pos_sale_replay_verdict(v_s) = 'superseded', 'the verdict names it';
  perform pg_temp.raises(
    format($q$ select record_sale(%L::jsonb, '[]'::jsonb) $q$, pg_temp.tab_sale(v_s, pg_temp.lt('2026-02-14 12:30'), 11)),
    'SALE_SUPERSEDED');
  assert (select count(*) from ledger_entries where sale_id = v_s) = 0, 'and posted nothing on the way out';
  update tabs set status = 'void' where id = v_tab;   -- an open tab would block a later block's close
end $$;

-- ── 2. reopen_tab on an ALREADY superseded sale is a no-op ───────────────────
-- The second reopen must not reverse revenue twice, re-insert the rebuilt lines a second
-- time, or clear a sale id the first reopen already cleared.
select pg_temp.mode('calendar');
do $$
declare v_tab uuid := '00000000-0000-4000-8000-000000009501';
        v_s1  uuid := '00000000-0000-4000-8000-000000009510';
        v_s2  uuid := '00000000-0000-4000-8000-000000009520';
begin
  perform pg_temp.tab(v_tab, pg_temp.lt('2026-02-15 12:00'));
  -- Split-pay the whole tab so the reopen has to REBUILD the items.
  perform pay_tab_items(v_tab, pg_temp.tab_sale(v_s1, pg_temp.lt('2026-02-15 12:05'), 3),
    jsonb_build_array(jsonb_build_object('tab_item_id', '00000000-0000-4000-8000-000000009501',
      'product_id', '00000000-0000-4000-8000-000000000001', 'qty', 1, 'unit_price_usd', 3, 'unit_cost_usd', 1)));
  perform pay_tab_items(v_tab, pg_temp.tab_sale(v_s2, pg_temp.lt('2026-02-15 12:20'), 8), pg_temp.tab_lines(v_tab));

  perform reopen_tab(v_tab);
  assert (select count(*) from tab_items where tab_id = v_tab) = 2, 'rebuilt from the last split';
  perform reopen_tab(v_tab);   -- the double tap / the drain's second pass
  assert (select count(*) from tab_items where tab_id = v_tab) = 2, 'the second reopen rebuilt nothing extra';
  assert (select status  from tabs where id = v_tab) = 'open', 'still open';
  assert (select sale_id from tabs where id = v_tab) is null, 'still detached';
  -- The FIRST split was never superseded: its money must survive both reopens.
  assert (select superseded_at from sales where id = v_s1) is null, 'the earlier split stays live';
  assert (select count(*) from ledger_entries where sale_id = v_s1 and category = 'sale_revenue') = 1,
         'and keeps its one revenue row';
  assert (select expected_usd from day_expected('2026-02-15')) = 3, 'the day expects the 3 that was actually taken';
  update tabs set status = 'void' where id = v_tab;
end $$;

-- ── 3. sync_tab cannot replace the items of a tab closed by another path ─────
select pg_temp.mode('calendar');
do $$
declare v_tab uuid := '00000000-0000-4000-8000-000000009601';
        v_s   uuid := '00000000-0000-4000-8000-000000009602';
        v_status text;
begin
  perform pg_temp.tab(v_tab, pg_temp.lt('2026-02-16 12:00'));
  perform checkout_tab(v_tab, pg_temp.tab_sale(v_s, pg_temp.lt('2026-02-16 12:30'), 11), pg_temp.tab_lines(v_tab));

  -- A window that never saw the checkout pushes its whole tab, with an extra line.
  v_status := sync_tab(
    jsonb_build_object('id', v_tab, 'label', 'ghost', 'status', 'open', 'opened_at', pg_temp.lt('2026-02-16 12:00')),
    jsonb_build_array(jsonb_build_object('id', '00000000-0000-4000-8000-000000009610',
      'product_id', '00000000-0000-4000-8000-000000000001', 'qty', 9, 'unit_price_usd', 3)));
  assert v_status = 'closed', 'the short-circuit tells the client whose tab it is';
  assert (select label  from tabs where id = v_tab) <> 'ghost', 'the label was not overwritten';
  assert (select status from tabs where id = v_tab) = 'closed', 'the tab was not reopened';
  assert (select sale_id from tabs where id = v_tab) = v_s, 'the sale still hangs off it';
  assert (select count(*) from tab_items where tab_id = v_tab) = 2, 'the billed lines were not replaced';
  assert (select coalesce(sum(qty), 0) from tab_items where tab_id = v_tab and qty = 9) = 0, 'no ghost line landed';
  assert (select expected_usd from day_expected('2026-02-16')) = 11, 'and the day still expects the recorded 11';
end $$;

-- ── 4. The fully comped sale ($0) ────────────────────────────────────────────
-- A $0 sale posts no revenue row by design. It must still be a sale everywhere else: in
-- the history, in the aggregate, on its business day — and amendable.
select pg_temp.mode('calendar');
do $$
declare v_id uuid := '00000000-0000-4000-8000-000000009701'; v_c uuid;
begin
  perform pg_temp.sale(v_id, pg_temp.lt('2026-02-17 12:00'), 0);
  assert (select count(*) from sales      where id = v_id) = 1, 'the sale exists';
  assert (select count(*) from sale_lines where sale_id = v_id) = 1, 'with its comped line';
  assert (select business_date from sales where id = v_id) = '2026-02-17', 'stamped like any other sale';
  assert (select count(*) from ledger_entries where sale_id = v_id) = 0, 'no revenue row for zero money';
  assert (select count(*) from list_pos_sales(null, 100, '2026-02-17')) = 1, 'visible in the history';
  assert (select sale_count from sales_revenue_cogs(pg_temp.lt('2026-02-17 00:00'), pg_temp.lt('2026-02-18 00:00'))) = 1,
         'counted by the aggregate';
  assert (select expected_usd from day_expected('2026-02-17')) = 0, 'and adds nothing to the drawer';

  -- A tip added afterwards is real cash and must reach the drawer.
  perform amend_sale_tip(v_id, 3);
  assert (select count(*) from ledger_entries where sale_id = v_id and category = 'tip') = 1, 'the tip row exists';
  assert (select business_date from ledger_entries where sale_id = v_id and category = 'tip') = '2026-02-17',
         'stamped with the SALE''s day, not re-derived';
  assert (select expected_usd from day_expected('2026-02-17')) = 3, 'the drawer expects the tip';

  v_c := close_day('2026-02-17', 3, 0);
  assert (select expected_usd from day_closes where id = v_c) = 3, 'the close sees it';
  assert (select variance_usd from day_closes where id = v_c) = 0, 'and balances';
  assert (select stale_at from day_closes where id = v_c) is null, 'nothing flagged it';

  -- Tip back to zero: the row goes, the drawer follows.
  perform amend_sale_tip(v_id, 0);
  assert (select count(*) from ledger_entries where sale_id = v_id) = 0, 'the tip row is gone';
  assert (select expected_usd from day_expected('2026-02-17')) = 0, 'and so is the expectation';
  assert (select stale_at from day_closes where id = v_c) is not null, 'the close it invalidated is flagged';
end $$;

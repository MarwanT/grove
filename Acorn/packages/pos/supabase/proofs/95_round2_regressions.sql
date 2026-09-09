-- Round 2 (reviewer B) findings R2-2 … R2-9, each now asserting the FIXED behaviour.
-- (R2-1 — the three ledger writers straddling close_day — needs two sessions; run by hand
-- and recorded in docs/migrations.md.) Bite: revert the matching block in the functions
-- file and the named assertion fails.
select pg_temp.mode('calendar');

-- R2-2  amend_sale_tip refuses a superseded sale
select pg_temp.tab('00000000-0000-4000-8000-00000000b101', pg_temp.lt('2026-02-10 12:00'));
select checkout_tab('00000000-0000-4000-8000-00000000b101',
  pg_temp.tab_sale('00000000-0000-4000-8000-00000000b102', pg_temp.lt('2026-02-10 12:30'), 11),
  pg_temp.tab_lines('00000000-0000-4000-8000-00000000b101'));
select reopen_tab('00000000-0000-4000-8000-00000000b101');
select pg_temp.raises($q$ select amend_sale_tip('00000000-0000-4000-8000-00000000b102', 7) $q$, 'SALE_SUPERSEDED');
do $$ begin
  assert (select expected_usd from day_expected('2026-02-10')) = 0, 'no money resurrected on the reversed sale';
  assert (select count(*) from ledger_entries where sale_id = '00000000-0000-4000-8000-00000000b102') = 0, 'no ledger row on it';
end $$;

-- R2-3  a re-priced line since pricing is TAB_CHANGED
select pg_temp.tab('00000000-0000-4000-8000-00000000b201', pg_temp.lt('2026-02-11 12:00'));
create temp table r2_lines as select pg_temp.tab_lines('00000000-0000-4000-8000-00000000b201') as lines;
update tab_items set unit_price_usd = 30 where tab_id = '00000000-0000-4000-8000-00000000b201' and unit_price_usd = 3;
select pg_temp.raises($q$ select checkout_tab('00000000-0000-4000-8000-00000000b201',
  pg_temp.tab_sale('00000000-0000-4000-8000-00000000b202', pg_temp.lt('2026-02-11 12:30'), 11),
  (select lines from r2_lines)) $q$, 'TAB_CHANGED');
-- and the same line id turned into a custom line (the payload still names the product)
update tab_items set unit_price_usd = 3 where tab_id = '00000000-0000-4000-8000-00000000b201' and unit_price_usd = 30;
update tab_items set product_id = null, label = 'Custom', unit_price_usd = 3
  where id = '00000000-0000-4000-8000-00000000b201';
select pg_temp.raises($q$ select checkout_tab('00000000-0000-4000-8000-00000000b201',
  pg_temp.tab_sale('00000000-0000-4000-8000-00000000b202', pg_temp.lt('2026-02-11 12:30'), 11),
  (select lines from r2_lines)) $q$, 'TAB_CHANGED');
do $$ begin
  assert (select status from tabs where id = '00000000-0000-4000-8000-00000000b201') = 'open', 'tab still open';
  assert (select count(*) from sales where id = '00000000-0000-4000-8000-00000000b202') = 0, 'nothing booked';
end $$;
-- a line the tab holds with NO price (a custom line priced only in the payload) still passes
update tab_items set product_id = '00000000-0000-4000-8000-000000000001', unit_price_usd = null
  where id = '00000000-0000-4000-8000-00000000b201';
select checkout_tab('00000000-0000-4000-8000-00000000b201',
  pg_temp.tab_sale('00000000-0000-4000-8000-00000000b202', pg_temp.lt('2026-02-11 12:30'), 11),
  pg_temp.tab_lines('00000000-0000-4000-8000-00000000b201'));
do $$ begin assert (select status from tabs where id = '00000000-0000-4000-8000-00000000b201') = 'closed', 'unpriced tab line checks out at the payload price'; end $$;

-- R2-4  a duplicated tab_item_id cannot stand in for a missing line
select pg_temp.tab('00000000-0000-4000-8000-00000000b301', pg_temp.lt('2026-02-12 12:00'));
select pg_temp.raises($q$ select checkout_tab('00000000-0000-4000-8000-00000000b301',
  pg_temp.tab_sale('00000000-0000-4000-8000-00000000b302', pg_temp.lt('2026-02-12 12:30'), 6),
  jsonb_build_array((pg_temp.tab_lines('00000000-0000-4000-8000-00000000b301'))->0,
                    (pg_temp.tab_lines('00000000-0000-4000-8000-00000000b301'))->0)) $q$, 'TAB_CHANGED');
do $$ begin
  assert (select status from tabs where id = '00000000-0000-4000-8000-00000000b301') = 'open', 'tab open';
  assert (select count(*) from sale_lines where sale_id = '00000000-0000-4000-8000-00000000b302') = 0, 'no double line';
end $$;

-- R2-5  a void tab raises instead of returning a NULL "sale id"
select pg_temp.tab('00000000-0000-4000-8000-00000000b401', pg_temp.lt('2026-02-13 12:00'));
update tabs set status = 'void' where id = '00000000-0000-4000-8000-00000000b401';
select pg_temp.raises($q$ select checkout_tab('00000000-0000-4000-8000-00000000b401',
  pg_temp.tab_sale('00000000-0000-4000-8000-00000000b402', pg_temp.lt('2026-02-13 12:30'), 11),
  pg_temp.tab_lines('00000000-0000-4000-8000-00000000b401')) $q$, 'TAB_VOID');
do $$ begin assert (select count(*) from sales where tab_id = '00000000-0000-4000-8000-00000000b401') = 0, 'nothing booked on a void tab'; end $$;

-- R2-6  a non-positive split quantity is refused
select pg_temp.tab('00000000-0000-4000-8000-00000000b501', pg_temp.lt('2026-02-14 12:00'));
select pg_temp.raises($q$ select pay_tab_items('00000000-0000-4000-8000-00000000b501',
  pg_temp.tab_sale('00000000-0000-4000-8000-00000000b502', pg_temp.lt('2026-02-14 12:30'), 5),
  jsonb_build_array(jsonb_build_object('tab_item_id', '00000000-0000-4000-8000-00000000b501',
    'product_id', '00000000-0000-4000-8000-000000000001', 'qty', -3, 'unit_price_usd', 3, 'unit_cost_usd', 1))) $q$,
  'Paying a non-positive quantity.');
select pg_temp.raises($q$ select pay_tab_items('00000000-0000-4000-8000-00000000b501',
  pg_temp.tab_sale('00000000-0000-4000-8000-00000000b502', pg_temp.lt('2026-02-14 12:30'), 5),
  jsonb_build_array(jsonb_build_object('tab_item_id', '00000000-0000-4000-8000-00000000b501',
    'product_id', '00000000-0000-4000-8000-000000000001', 'qty', 0, 'unit_price_usd', 3, 'unit_cost_usd', 1))) $q$,
  'Paying a non-positive quantity.');
do $$ begin assert (select qty from tab_items where id = '00000000-0000-4000-8000-00000000b501') = 2, 'the line did not grow'; end $$;

-- R2-7  an empty checkout is refused
insert into tabs (id, label, opened_at) values ('00000000-0000-4000-8000-00000000b601', 'Empty', pg_temp.lt('2026-02-15 12:00'));
select pg_temp.raises($q$ select checkout_tab('00000000-0000-4000-8000-00000000b601',
  pg_temp.tab_sale('00000000-0000-4000-8000-00000000b602', pg_temp.lt('2026-02-15 12:30'), 99), '[]'::jsonb) $q$, 'TAB_EMPTY');
do $$ begin assert (select count(*) from sales where id = '00000000-0000-4000-8000-00000000b602') = 0, 'no revenue against nothing'; end $$;

-- R2-8  an LBP sale needs a rate or its native amount
select pg_temp.raises($q$ select pg_temp.sale('00000000-0000-4000-8000-00000000b701', pg_temp.lt('2026-02-16 12:00'),
  10, 'quick', null, 'lbp', null, 0, null) $q$, 'LBP_RATE_REQUIRED');
select pg_temp.sale('00000000-0000-4000-8000-00000000b702', pg_temp.lt('2026-02-16 12:00'), 10, 'quick', null, 'lbp', null, 0, 900000);   -- native amount alone is enough
select pg_temp.sale('00000000-0000-4000-8000-00000000b703', pg_temp.lt('2026-02-16 12:00'), 10, 'quick', null, 'lbp', 90000, 0, null);   -- so is a rate
do $$ begin
  assert (select expected_lbp from day_expected('2026-02-16')) = 900000 + 900000, 'both legs counted in LBP';
end $$;

-- R2-9  amend_sale_date moves the tab's business date with the sale
select pg_temp.tab('00000000-0000-4000-8000-00000000b801', pg_temp.lt('2026-02-17 12:00'));
select checkout_tab('00000000-0000-4000-8000-00000000b801',
  pg_temp.tab_sale('00000000-0000-4000-8000-00000000b802', pg_temp.lt('2026-02-17 12:30'), 11),
  pg_temp.tab_lines('00000000-0000-4000-8000-00000000b801'));
select amend_sale_date('00000000-0000-4000-8000-00000000b802', pg_temp.lt('2026-02-19 12:30'));
do $$ begin
  assert (select business_date from tabs where id = '00000000-0000-4000-8000-00000000b801') = '2026-02-19', 'tab follows its sale';
  assert (select business_date from sales where id = '00000000-0000-4000-8000-00000000b802') = '2026-02-19', 'sale moved';
end $$;

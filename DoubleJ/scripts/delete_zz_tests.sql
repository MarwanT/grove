-- Delete the leftover zz-* test data created while building reopen/versioning +
-- sale-date editing (2026-07-31 → 08-01). VERIFIED read-only beforehand: these are
-- the only zz rows, and all are test fixtures (single trivial items; one uses a custom
-- 'ANTIJOIN-CHECK' line label — there is NO such catalog product).
--
-- Targets (by EXACT label / note, never a blanket `zz-%`):
--   tabs  'zz-antijoin-test' ($1, custom line), 'zz-reopen' (live $7 = 1x Plain,
--         + 2 superseded revision sales $14/$7), 'zz-date-tab' ($8, 1x Bruschetta)
--   sale  note = 'zz-test-backdate' ($8, 1x Bruschetta quick sale)
--
-- Stock: only Plain is `produced` (draws the pool). The sole outstanding draw is 1x
-- Plain from zz-reopen's LIVE sale (Bruschetta is `assembled` → no draw; the superseded
-- Plain draws were already reversed by reopen). So we post one +1 Plain compensation.
--
-- A full DB dump was taken to backups/ before running this (see CLAUDE.md).

begin;

create temp table _zz_tabs on commit drop as
  select id from tabs where label in ('zz-antijoin-test', 'zz-reopen', 'zz-date-tab');

create temp table _zz_sales on commit drop as
  select s.id
  from sales s
  where s.tab_id in (select id from _zz_tabs)
     or s.note = 'zz-test-backdate';

-- Restore the outstanding produced-stock draw from LIVE zz sales (superseded were
-- already reversed at reopen time), so on-hand isn't left short. Runs BEFORE the
-- sale_lines delete since it reads them. Expected: exactly +1 Plain.
insert into product_movements (product_id, qty, reason, occurred_at, note)
select sl.product_id, sl.qty, 'adjustment', now(),
       'zz test cleanup: restore draw of sale ' || sl.sale_id
from sale_lines sl
join sales    s on s.id = sl.sale_id
join products p on p.id = sl.product_id
where sl.sale_id in (select id from _zz_sales)
  and s.superseded_at is null
  and p.cost_class = 'produced';

-- Money rows for the target sales.
delete from ledger_entries where sale_id in (select id from _zz_sales);
delete from sale_lines     where sale_id in (select id from _zz_sales);
delete from sales          where id      in (select id from _zz_sales);

-- The tabs themselves (tab_items also cascade on the FK; explicit for clarity).
delete from tab_items where tab_id in (select id from _zz_tabs);
delete from tabs      where id     in (select id from _zz_tabs);

commit;

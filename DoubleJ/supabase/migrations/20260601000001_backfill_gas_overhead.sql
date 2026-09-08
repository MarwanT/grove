-- One-shot data backfill: attach the Gas overhead to historical breads.
--
-- Phase 2.9 step 3 introduced bread_overheads (snapshots from
-- additional_costs at bread-creation time). Only app-created breads gain
-- those rows; the ~200 migrated historical breads were left without a
-- Gas row, so their on-orders "cost" undercounted by $0.50 vs. the
-- original sheet's Cost column.
--
-- This script inserts one Gas row per historical bread that doesn't
-- already have one. Idempotent — re-running produces no duplicates.
--
-- Personnel overheads (Kneading fee, Baking fee) are deliberately NOT
-- backfilled, mirroring the design decision logged in CLAUDE.md:
-- historical bakers were paid the full amount each, not a split, so
-- backfilling would mis-attribute payroll. Payroll starts the day P2.9
-- shipped.

insert into bread_overheads (bread_id, label, cost_usd, displayed)
select b.id, 'Gas', 0.50, true
from breads b
left join bread_overheads bo
  on bo.bread_id = b.id and bo.label = 'Gas'
where bo.id is null;

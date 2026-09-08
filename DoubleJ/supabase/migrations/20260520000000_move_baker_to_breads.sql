-- Move baker_id from orders to breads.
-- Reason: per-bread baker matches the legacy sheet's data model and is needed
-- for "breads baked per baker" stats. An order can have breads baked by
-- different bakers (verified in the migration source data).
--
-- Run once against the existing database. Idempotent.

alter table breads
  add column if not exists baker_id uuid references auth.users;

-- Backfill from orders for any existing rows (safe if no rows exist yet).
update breads b
set    baker_id = o.baker_id
from   orders o
where  b.order_id = o.id
  and  b.baker_id is null
  and  o.baker_id is not null;

alter table orders
  drop column if exists baker_id;

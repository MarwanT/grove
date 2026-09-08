-- ── Phase 3: drop 'delivered' from breads.state ─────────────────────────────
--
-- Item production ends at `baked`. Delivery moved to `orders.delivered_at`
-- in Phase 1 + Phase 2 wired the UI; this phase removes `delivered` from
-- the item state machine and narrows the CHECK constraint.
--
-- The historical `breads.delivered_at` timestamp column is kept as a
-- breadcrumb (which physical loaf was handed over when). Phase 6 may
-- drop it later if it turns out to be useless.
--
-- Idempotent: re-runs after a partial apply find no delivered rows and
-- skip the constraint swap if the old one is already gone.

-- 1. Migrate any leftover `delivered` items to `baked`. The order's
--    delivered_at is already populated from Phase 1, so the delivery
--    fact survives at the order level.
update breads set state = 'baked' where state = 'delivered';

-- 2. Drop the existing CHECK on breads.state (its name is auto-assigned;
--    find it by definition pattern). Then add the narrowed one.
do $$
declare
  c text;
begin
  select conname into c
    from pg_constraint
   where conrelid = 'breads'::regclass
     and contype  = 'c'
     and pg_get_constraintdef(oid) ilike '%delivered%';
  if c is not null then
    execute format('alter table breads drop constraint %I', c);
  end if;
end $$;

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'breads_state_check'
       and conrelid = 'breads'::regclass
  ) then
    alter table breads
      add constraint breads_state_check
      check (state in ('ordered','kneaded','baked'));
  end if;
end $$;

-- ── Phase 4: add 'cancelled' to the item state machine ──────────────────────
--
-- Item-level cancel ships as the secondary affordance under the ⋯ menu on
-- the order detail page (order-level cancel cascades into this same state).
-- Cancelled items keep their cost on the books (the ingredients/labor are
-- already spent if they were past `ordered`) but contribute $0 to revenue.
--
-- breads.cancelled_at was already added in Phase 1's migration. This phase
-- only widens the CHECK constraint on breads.state.
--
-- Idempotent: looks up the existing constraint by definition and swaps it.

do $$
declare
  c text;
begin
  select conname into c
    from pg_constraint
   where conrelid = 'breads'::regclass
     and contype  = 'c'
     and pg_get_constraintdef(oid) ilike '%state%'
     and pg_get_constraintdef(oid) ilike '%baked%'
     and pg_get_constraintdef(oid) not ilike '%cancelled%';
  if c is not null then
    execute format('alter table breads drop constraint %I', c);
  end if;
end $$;

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'breads'::regclass
       and pg_get_constraintdef(oid) ilike '%cancelled%'
  ) then
    alter table breads
      add constraint breads_state_check
      check (state in ('ordered','kneaded','baked','cancelled'));
  end if;
end $$;

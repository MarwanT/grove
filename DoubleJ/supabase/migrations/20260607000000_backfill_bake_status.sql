-- ── Backfill bake status from current bread state ───────────────────────────
--
-- Pre-2026-06-07, only the bulk-state route (/api/bake-state) recomputed
-- bakes.status; advancing items one-by-one via /api/state left the parent
-- bake's status untouched. Any bake whose live items all ended at 'baked'
-- could stay stuck in 'in_progress' forever.
--
-- The auto-recompute is now wired into every item-mutating route, but
-- existing stale rows need a one-shot pass. This migration is that pass,
-- using the same logic as lib/services/bakeStatus.ts:computeBakeStatus():
--
--   - cancelled items are ignored
--   - no live items → planning
--   - all live items baked → done
--   - any live item past ordered → in_progress
--   - otherwise → planning
--
-- 'cancelled' bake status is set explicitly elsewhere and stays sticky.
-- Idempotent — safe to run multiple times.

update bakes b
set status = case
  when not exists (
    select 1 from breads
    where bake_id = b.id and state <> 'cancelled'
  ) then 'planning'
  when not exists (
    select 1 from breads
    where bake_id = b.id and state <> 'cancelled' and state <> 'baked'
  ) then 'done'
  when exists (
    select 1 from breads
    where bake_id = b.id and state <> 'cancelled' and state <> 'ordered'
  ) then 'in_progress'
  else 'planning'
end
where b.status <> 'cancelled';

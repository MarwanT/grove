-- RBAC step 6 — take the RPCs away from the browser too.
-- Design: docs/rbac-2026-08-10.md
--
-- Step 5 denied table access, but functions are a separate permission. A SECURITY
-- DEFINER function in particular runs with its owner's rights, so it would still work
-- from a browser session even with every table policy gone — `record_sale` would happily
-- post revenue and draw down stock for anyone with an account.
--
-- The schema comment above the old blanket policy called this out by name a month before
-- it mattered: "the money-writing RPCs (record_sale, checkout_tab, sync_tab,
-- amend_sale_tip, amend_sale_date, pay_tab_items, reopen_tab) are reachable directly from
-- the browser under this policy, bypassing the routes' server-side COGS."
--
-- Revoking the whole schema rather than a list of names, because a list is a thing to
-- forget: nothing in the browser calls an RPC any more (the browser client is used only
-- for auth), so there is no reason for `authenticated` to execute anything here. A new
-- function is then locked down by default rather than by remembering to add it.
--
-- service_role is unaffected — it is a superuser-ish role that bypasses this.
--
-- Note trigger functions keep working: Postgres does not check EXECUTE on a trigger
-- function against the statement's user, so `mark_day_close_stale` and `handle_new_user`
-- still fire normally.
--
-- ROLLBACK, if something legitimately needed one:
--   grant execute on function public.<name>(<args>) to authenticated;

-- Must revoke from PUBLIC, not just from authenticated. Postgres grants EXECUTE to
-- PUBLIC on every function at creation, and `authenticated` inherits through PUBLIC — so
-- revoking from the role alone changes nothing at all. Verified the hard way: after a
-- revoke that named only authenticated/anon, record_sale still ran (it merely failed
-- later on RLS) and sales_revenue_cogs succeeded outright.
--
-- Revoking from PUBLIC also strips service_role, which holds no explicit grant of its
-- own, so it is granted back immediately below. Without that the whole app 403s.
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to service_role', f.sig);
  end loop;
end $$;

-- Stop future functions being executable by default. Without this, PUBLIC (which
-- `authenticated` belongs to) gets EXECUTE on every newly created function, quietly
-- undoing the above for anything added later.
alter default privileges in schema public revoke execute on functions from public;

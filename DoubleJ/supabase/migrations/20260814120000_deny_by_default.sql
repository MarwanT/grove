-- RBAC step 5 — cut the browser off from the tables entirely.
-- Design: docs/rbac-2026-08-10.md
--
-- Until now every logged-in account could read and write all 25 tables straight from a
-- browser console, because the blanket policy checked `auth.role() = 'authenticated'` —
-- the Postgres role from the JWT, which is 'authenticated' for *everyone*, not an
-- application role.
--
-- With RLS enabled and NO policy, Postgres denies the `authenticated` role outright.
-- The app is unaffected: every read and write now goes through a service-role client
-- (`lib/supabase-admin.ts`), and service_role has BYPASSRLS. Permissions are enforced in
-- TypeScript at one choke point instead — `authedRoute`'s `role` option for API routes,
-- `requireRole`/`requireOwner` for pages.
--
-- PRECONDITION, verified before writing this: no code path reads a table with a
-- user-session client. The seven files still holding the cookie client and the three
-- holding the browser client call only `supabase.auth.*` — no `.from()`, no `.rpc()`.
--
-- ROLLBACK, if pages come back empty: re-create the blanket grant. Keep this to hand.
--   do $$ declare t text; begin
--     foreach t in array array[ ...table list... ] loop
--       execute format('create policy "authenticated_full_access" on %I
--                       for all using (auth.role() = ''authenticated'')
--                       with check (auth.role() = ''authenticated'')', t);
--     end loop; end $$;

-- ── Drop every existing policy in public ─────────────────────────────────────
-- Driven off pg_policies rather than a hardcoded list so nothing is missed: this
-- includes `authenticated_full_access` on the 25 tables plus the day_closes and
-- profiles policies added by the day-close work. The day_closes owner-check
-- (`using (is_owner())`) is deliberately going too — it is unreachable now that the
-- browser cannot touch the table, and its enforcement moved into the route in step 2.
do $$
declare pol record;
begin
  for pol in
    select tablename, policyname from pg_policies where schemaname = 'public'
  loop
    execute format('drop policy %I on public.%I', pol.policyname, pol.tablename);
  end loop;
end $$;

-- ── Ensure RLS is actually on everywhere ─────────────────────────────────────
-- Dropping policies only denies if RLS is enabled; a table with RLS *disabled* and no
-- policy is wide open. Enabling it on every public table closes that gap, including for
-- any table added later that forgot the `enable row level security` line.
do $$
declare t record;
begin
  for t in
    select c.relname
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relkind = 'r'
      and c.relname <> 'schema_migrations'
  loop
    execute format('alter table public.%I enable row level security', t.relname);
  end loop;
end $$;

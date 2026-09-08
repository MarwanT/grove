-- Phase B, slice 1 — end-of-day close.  Design: docs/day-close-2026-08-07.md
--
-- Reconciles the physical cash drawer against what the ledger says was taken.
-- The drawer is emptied nightly (no float), tips sit in the drawer alongside sales
-- cash, a cashier closes and an owner reviews, and a non-zero variance requires a note.
--
-- The load-bearing rule: the drawer holds USD *and* LBP notes while sales are booked
-- USD-canonical at the rate current at each sale. Reconciling via a single USD total
-- would manufacture a variance out of FX drift alone, so each currency reconciles in
-- its own native units and the USD equivalent is derived afterwards.

-- ── Roles ────────────────────────────────────────────────────────────────────
-- Minimal role plumbing only: "cashier closes, owner reviews" is the first permission
-- in the app that is load-bearing rather than cosmetic. Full RBAC (replacing the
-- blanket authenticated_full_access policy, the secret-key server client, revoking the
-- money RPCs) is docs/auth-and-roles-2026-08-06.md Part 2 and still has to land before
-- a cashier account exists.
do $$ begin
  create type user_role as enum ('owner', 'cashier');
exception when duplicate_object then null;
end $$;

create table if not exists profiles (
  id           uuid primary key references auth.users on delete cascade,
  role         user_role   not null default 'cashier',   -- least privilege by default
  display_name text,
  created_at   timestamptz not null default now()
);

-- Everyone who exists today is an owner (Marwan, Khalil).
insert into profiles (id, role)
select id, 'owner' from auth.users
on conflict (id) do nothing;

-- New accounts (dashboard invites — public signup is disabled) get a profile
-- automatically, defaulting to the least-privileged role.
create or replace function handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id) values (new.id) on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function handle_new_user();

create or replace function is_owner() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and role = 'owner');
$$;

-- profiles is the source of truth for authorisation, so it must NOT fall under the
-- blanket authenticated_full_access grant — that would let a cashier promote itself to
-- owner from the browser. Readable by any session; writable only with the secret key
-- (no insert/update/delete policy exists, so RLS denies those to `authenticated`).
alter table profiles enable row level security;
drop policy if exists profiles_read on profiles;
create policy profiles_read on profiles for select using (auth.role() = 'authenticated');

-- ── Day closes ───────────────────────────────────────────────────────────────
create table if not exists day_closes (
  id             uuid primary key default gen_random_uuid(),
  business_date  date not null unique,

  -- Counted: physical notes, native units.
  counted_usd    numeric not null check (counted_usd >= 0),
  counted_lbp    numeric not null check (counted_lbp >= 0),

  -- Expected + variance are SNAPSHOT at close, never recomputed on read. A close is a
  -- point-in-time attestation: if it were derived, a later amendment would retroactively
  -- rewrite a variance that has already been counted, explained and signed off.
  expected_usd   numeric not null,
  expected_lbp   numeric not null,
  variance_usd   numeric not null,
  variance_lbp   numeric not null,
  usd_lbp_rate   numeric check (usd_lbp_rate > 0),   -- closing rate, for the USD equivalent

  note           text,
  closed_at      timestamptz not null default now(),
  closed_by      uuid references auth.users on delete set null,
  reviewed_at    timestamptz,
  reviewed_by    uuid references auth.users on delete set null,
  -- Set when a sale underlying this date changes after the fact, so a close that no
  -- longer matches its own day says so rather than quietly lying.
  stale_at       timestamptz,

  constraint variance_needs_note
    check ((variance_usd = 0 and variance_lbp = 0) or nullif(btrim(note), '') is not null)
);

create index if not exists day_closes_date_idx on day_closes (business_date desc);

alter table day_closes enable row level security;
drop policy if exists day_closes_read   on day_closes;
drop policy if exists day_closes_insert on day_closes;
drop policy if exists day_closes_update on day_closes;
create policy day_closes_read   on day_closes for select using (auth.role() = 'authenticated');
create policy day_closes_insert on day_closes for insert with check (auth.role() = 'authenticated');
-- Review + correction are owner-only; this is the actual enforcement of
-- "cashier closes, owner reviews", not the UI.
create policy day_closes_update on day_closes for update using (is_owner());

-- ── Expected takings for a business date ─────────────────────────────────────
-- `occurred_at` is timestamptz; a bare ::date would bucket by UTC and misfile
-- late-evening trade, so the business date is always cast in Beirut local time.
create or replace function day_expected(p_business_date date)
returns table (expected_usd numeric, expected_lbp numeric)
language sql stable as $$
  select
    coalesce(sum(case when coalesce(currency, 'usd') = 'usd' then amount_usd else 0 end), 0),
    -- amount_original is the native LBP amount; coalesce covers older rows that
    -- predate it being written consistently.
    coalesce(sum(case when currency = 'lbp'
                      then coalesce(amount_original, amount_usd * usd_lbp_rate)
                      else 0 end), 0)
  from ledger_entries
  where category in ('sale_revenue', 'tip')
    and (occurred_at at time zone 'Asia/Beirut')::date = p_business_date;
$$;

-- ── Close a day ──────────────────────────────────────────────────────────────
-- Guard + insert + ledger post in one statement, matching record_sale/checkout_tab.
create or replace function close_day(
  p_business_date date,
  p_counted_usd   numeric,
  p_counted_lbp   numeric,
  p_rate          numeric default null,
  p_note          text    default null
) returns uuid
language plpgsql as $$
declare
  v_expected_usd numeric;
  v_expected_lbp numeric;
  v_var_usd      numeric;
  v_var_lbp      numeric;
  v_var_total    numeric;
  v_open_tabs    int;
  v_id           uuid;
begin
  if p_business_date is null then
    raise exception 'A business date is required';
  end if;
  if p_counted_usd is null or p_counted_usd < 0 or p_counted_lbp is null or p_counted_lbp < 0 then
    raise exception 'Counted cash must be zero or more in both currencies';
  end if;

  -- An open tab is revenue neither collected nor in the drawer, so closing over one
  -- guarantees a phantom variance. Refuse and let the user resolve them first.
  select count(*) into v_open_tabs from tabs where status = 'open';
  if v_open_tabs > 0 then
    raise exception 'Resolve % open tab(s) before closing the day', v_open_tabs;
  end if;

  select e.expected_usd, e.expected_lbp into v_expected_usd, v_expected_lbp
  from day_expected(p_business_date) e;

  v_var_usd := p_counted_usd - v_expected_usd;
  v_var_lbp := p_counted_lbp - v_expected_lbp;

  -- Any LBP in play needs a rate, or the variance cannot be expressed in USD at all.
  if (v_var_lbp <> 0 or p_counted_lbp > 0 or v_expected_lbp > 0)
     and (p_rate is null or p_rate <= 0) then
    raise exception 'A USD/LBP rate is required to close a day with LBP cash';
  end if;

  v_var_total := v_var_usd + case when p_rate > 0 then v_var_lbp / p_rate else 0 end;

  insert into day_closes (
    business_date, counted_usd, counted_lbp,
    expected_usd, expected_lbp, variance_usd, variance_lbp,
    usd_lbp_rate, note, closed_by
  ) values (
    p_business_date, p_counted_usd, p_counted_lbp,
    v_expected_usd, v_expected_lbp, v_var_usd, v_var_lbp,
    p_rate, nullif(btrim(p_note), ''), auth.uid()
  ) returning id into v_id;

  -- Post the variance so the ledger's cash position tracks physical reality instead of
  -- idealised takings. Without this the two drift by exactly the accumulated variances.
  if v_var_total <> 0 then
    insert into ledger_entries
      (occurred_at, direction, category, amount_usd, note)
    values (
      (p_business_date + time '23:59')::timestamp at time zone 'Asia/Beirut',
      case when v_var_total > 0 then 'in' else 'out' end,
      'cash_variance',
      abs(v_var_total),
      coalesce(nullif(btrim(p_note), ''), 'Day close variance')
    );
  end if;

  return v_id;
end $$;

-- ── Staleness ────────────────────────────────────────────────────────────────
-- Marking is a trigger on ledger_entries rather than edits inside reopen_tab /
-- amend_sale_tip: it catches every past and future writer without rewriting those
-- functions, and cannot be forgotten by a new one. `cash_variance` is excluded or
-- close_day would instantly mark its own close stale.
create or replace function mark_day_close_stale() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_old date;
  v_new date;
begin
  if TG_OP <> 'INSERT' and old.category in ('sale_revenue', 'tip') then
    v_old := (old.occurred_at at time zone 'Asia/Beirut')::date;
  end if;
  if TG_OP <> 'DELETE' and new.category in ('sale_revenue', 'tip') then
    v_new := (new.occurred_at at time zone 'Asia/Beirut')::date;
  end if;

  -- An UPDATE that moves a sale across midnight invalidates both days.
  update day_closes set stale_at = now()
  where business_date in (v_old, v_new) and stale_at is null;

  return case when TG_OP = 'DELETE' then old else new end;
end $$;

drop trigger if exists ledger_marks_close_stale on ledger_entries;
create trigger ledger_marks_close_stale
  after insert or update or delete on ledger_entries
  for each row execute function mark_day_close_stale();

-- ── Block date moves across a reconciliation boundary ────────────────────────
-- Recreated from the original with one added guard. amend_sale_tip and reopen_tab are
-- deliberately NOT blocked — they mark the close stale (above) instead, so a genuine
-- next-morning correction stays possible.
create or replace function amend_sale_date(p_sale_id uuid, p_occurred_at timestamptz) returns void
language plpgsql as $$
declare
  v_current_at timestamptz;
begin
  if p_occurred_at is null then
    raise exception 'A date is required';
  end if;

  select occurred_at into v_current_at from sales where id = p_sale_id for update;
  if not found then
    raise exception 'Sale % not found', p_sale_id;
  end if;

  if exists (
    select 1 from day_closes
    where business_date in (
      (v_current_at  at time zone 'Asia/Beirut')::date,
      (p_occurred_at at time zone 'Asia/Beirut')::date
    )
  ) then
    raise exception
      'That date is already closed — moving a sale into or out of a closed day would '
      'invalidate a counted drawer. Reopen the close first.';
  end if;

  update sales          set occurred_at = p_occurred_at where id      = p_sale_id;
  update ledger_entries set occurred_at = p_occurred_at where sale_id = p_sale_id;
  update tabs           set closed_at   = p_occurred_at where sale_id = p_sale_id;
end $$;

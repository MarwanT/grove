-- Acorn POS baseline 1/3 — tables.
--
-- The module's whole schema in three idempotent files (tables → functions → triggers,
-- defaults, grants), so a fresh host applies them from empty and a live pre-baseline
-- database (Mallool, at Stage 3) applies the same files for convergence. Every statement
-- is re-runnable: `if not exists`, guarded constraints, four-step column additions
-- (add → backfill → set not null → set default).
--
-- Ownership: these nine tables and the functions in file 2 are the module's. A host
-- adds its own tables beside them and never edits these files — it adds a migration
-- after them. A host that writes `ledger_entries` directly must stamp `business_date`
-- (docs/contract.md).
--
-- Posture (inherited from Mallool's deny-by-default): RLS enabled on every table with
-- ZERO policies. All access is through the host's server on the service-role key; the
-- publishable key can read nothing. Function execution is locked in file 3.

-- ── Settings: one row, the module's runtime state ────────────────────────────
-- `time_zone` is the business's local zone for every date cast in SQL. `business_day_mode`:
-- 'calendar' = a sale belongs to its local calendar date; 'explicit' = the day stays open
-- until it is closed (a bar trading past midnight). `open_business_date` is the explicit
-- day currently open (null = none); state, not inference — see acorn_pos_business_date.
-- A missing row raises ACORN_POS_SETTINGS_MISSING everywhere; there is no silent fallback.
create table if not exists acorn_pos_settings (
  id                 smallint primary key check (id = 1),
  time_zone          text        not null default 'Asia/Beirut',
  business_day_mode  text        not null default 'calendar'
                       check (business_day_mode in ('calendar', 'explicit')),
  open_business_date date,
  updated_at         timestamptz not null default now()
);
insert into acorn_pos_settings (id) values (1) on conflict (id) do nothing;

-- The two pure helpers live here because the backfills below need them.
create or replace function acorn_pos_time_zone() returns text
language plpgsql stable as $$
declare v text;
begin
  select time_zone into v from acorn_pos_settings where id = 1;
  if v is null then raise exception 'ACORN_POS_SETTINGS_MISSING'; end if;
  return v;
end $$;

-- `occurred_at` is timestamptz; a bare ::date would bucket by UTC and misfile
-- late-evening trade, so every date cast goes through the business's zone.
create or replace function acorn_pos_local_date(p_at timestamptz) returns date
language sql stable as $$
  select (p_at at time zone acorn_pos_time_zone())::date
$$;

-- ── Catalog ──────────────────────────────────────────────────────────────────
create sequence if not exists menu_sections_code_seq;
create sequence if not exists products_code_seq;

create table if not exists menu_sections (
  id          uuid primary key default gen_random_uuid(),
  code        integer not null unique default nextval('menu_sections_code_seq'),
  name        text not null unique,
  sort_order  integer not null default 0,
  archived_at timestamptz,
  created_at  timestamptz default now()
);
create index if not exists menu_sections_sort_idx on menu_sections (sort_order, name);

-- Core product fields only. A host's cost model (Mallool's recipes and bill of
-- materials) lives in its own columns and tables; the module reads unit cost through
-- its CostPort — the plain `unit_cost_usd` column is the default port's source.
create table if not exists products (
  id            uuid primary key default gen_random_uuid(),
  code          integer not null unique default nextval('products_code_seq'),
  name          text not null unique,
  section_id    uuid references menu_sections on delete set null,
  menu_visible  boolean not null default true,
  retail_price  numeric check (retail_price >= 0),
  unit_cost_usd numeric check (unit_cost_usd >= 0),
  archived_at   timestamptz,
  created_at    timestamptz default now()
);
alter table products add column if not exists unit_cost_usd numeric check (unit_cost_usd >= 0);
create index if not exists products_section_idx on products (section_id);

-- ── Sales ────────────────────────────────────────────────────────────────────
-- `id` is CLIENT-minted (no default): record_sale is idempotent on it, so the offline
-- outbox replays cleanly. `channel` says which path rang the sale: 'quick' (counter),
-- 'tab' (a table checkout or split payment), 'external' (a host's own path, e.g.
-- Mallool's order handover). `business_date` is the day the sale belongs to, stamped
-- once at insert (file 3's trigger) and never re-derived: adding a close later must not
-- move a sale between days, the same attestation principle day_closes.expected_* follows.
create table if not exists sales (
  id            uuid primary key,
  occurred_at   timestamptz not null default now(),
  business_date date not null,
  channel       text not null default 'quick',
  currency      text not null check (currency in ('usd', 'lbp')),
  usd_lbp_rate  numeric check (usd_lbp_rate > 0),
  subtotal_usd  numeric not null default 0 check (subtotal_usd >= 0),
  discount_usd  numeric not null default 0 check (discount_usd >= 0),
  total_usd     numeric not null check (total_usd >= 0),
  tip_usd       numeric not null default 0 check (tip_usd >= 0),
  superseded_at timestamptz,
  note          text,
  created_at    timestamptz not null default now(),
  constraint sales_channel_check check (channel in ('quick', 'tab', 'external'))
);

-- ── Tabs ─────────────────────────────────────────────────────────────────────
create table if not exists tabs (
  id            uuid primary key default gen_random_uuid(),
  label         text not null,
  status        text not null default 'open' check (status in ('open', 'closed', 'void')),
  note          text,
  sale_id       uuid references sales on delete set null,
  opened_at     timestamptz not null default now(),
  closed_at     timestamptz,
  business_date date not null,
  created_at    timestamptz default now()
);
create index if not exists tabs_open_idx on tabs (status, opened_at);

-- sales.tab_id closes the loop (a table's sale versions are queryable). Added after
-- `tabs` exists; the named FK is guarded because Postgres has no
-- `add constraint if not exists`.
alter table sales add column if not exists tab_id uuid;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'sales_tab_id_fkey') then
    alter table sales add constraint sales_tab_id_fkey
      foreign key (tab_id) references tabs on delete set null;
  end if;
end $$;
create index if not exists sales_tab_idx on sales (tab_id) where tab_id is not null;

create table if not exists tab_items (
  id             uuid primary key default gen_random_uuid(),
  tab_id         uuid not null references tabs on delete cascade,
  product_id     uuid references products on delete restrict,
  label          text,
  qty            numeric not null check (qty > 0),
  unit_price_usd numeric check (unit_price_usd >= 0),
  delivered_qty  numeric not null default 0 check (delivered_qty >= 0),
  created_at     timestamptz default now(),
  constraint tab_items_product_or_label check (product_id is not null or label is not null)
);
create index if not exists tab_items_tab_idx on tab_items (tab_id);
create unique index if not exists tab_items_tab_product_uq
  on tab_items (tab_id, product_id) where product_id is not null;

-- ── Sale lines and the ledger ────────────────────────────────────────────────
create table if not exists sale_lines (
  id             uuid primary key default gen_random_uuid(),
  sale_id        uuid not null references sales on delete cascade,
  product_id     uuid references products on delete restrict,
  label          text,
  qty            numeric not null check (qty > 0),
  unit_price_usd numeric not null default 0 check (unit_price_usd >= 0),
  unit_cost_usd  numeric not null default 0 check (unit_cost_usd >= 0),
  created_at     timestamptz not null default now()
);
create index if not exists sale_lines_sale_idx    on sale_lines (sale_id);
create index if not exists sale_lines_product_idx on sale_lines (product_id);

-- The money spine. The module posts 'sale_revenue', 'tip' and 'cash_variance'; a host
-- may post its own categories against the same table (and must stamp business_date).
create table if not exists ledger_entries (
  id              uuid primary key default gen_random_uuid(),
  occurred_at     timestamptz not null default now(),
  business_date   date not null,
  direction       text not null check (direction in ('in', 'out')),
  category        text not null,
  amount_usd      numeric not null check (amount_usd >= 0),
  currency        text check (currency in ('usd', 'lbp')),
  amount_original numeric,
  usd_lbp_rate    numeric,
  sale_id         uuid references sales on delete set null,
  note            text,
  created_at      timestamptz not null default now()
);
create index if not exists ledger_entries_occurred_idx on ledger_entries (occurred_at);

-- ── Day closes ───────────────────────────────────────────────────────────────
-- Expected + variance are SNAPSHOT at close, never recomputed on read: a close is a
-- point-in-time attestation. `closed_at` is the FIRST close instant and is never bumped
-- (the business-day rule keys on it); a re-count stamps `amended_at`. `stale_at` is set
-- by the ledger trigger when a sale underlying the date changes after the close.
create table if not exists day_closes (
  id             uuid primary key default gen_random_uuid(),
  business_date  date not null unique,
  counted_usd    numeric not null check (counted_usd >= 0),
  counted_lbp    numeric not null check (counted_lbp >= 0),
  expected_usd   numeric not null,
  expected_lbp   numeric not null,
  variance_usd   numeric not null,
  variance_lbp   numeric not null,
  usd_lbp_rate   numeric check (usd_lbp_rate > 0),
  note           text,
  closed_at      timestamptz not null default now(),
  closed_by      uuid references auth.users on delete set null,
  amended_at     timestamptz,
  reviewed_at    timestamptz,
  reviewed_by    uuid references auth.users on delete set null,
  stale_at       timestamptz,
  constraint variance_needs_note
    check ((variance_usd = 0 and variance_lbp = 0) or nullif(btrim(note), '') is not null)
);
create index if not exists day_closes_date_idx on day_closes (business_date desc);

-- ── Convergence: a pre-baseline database (Mallool at Stage 3) ────────────────
-- On a fresh database every block below is a no-op. On a live one it adds the columns
-- this baseline introduced and backfills them from what the rows already say. A
-- business date is backfilled as the LOCAL calendar date of the row's instant — never
-- current_date — so history keeps the days it was reported under.
--
-- Not expressible here: Mallool's `channel = 'external' where order_id is not null`
-- (the module does not know order_id). It is the first line of Mallool's adoption
-- migration, and the window is closed by database-before-app in one push.
alter table sales add column if not exists channel text;
update sales set channel = case when tab_id is not null then 'tab' else 'quick' end where channel is null;
alter table sales alter column channel set not null;
alter table sales alter column channel set default 'quick';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'sales_channel_check') then
    alter table sales add constraint sales_channel_check check (channel in ('quick', 'tab', 'external'));
  end if;
end $$;

alter table sales add column if not exists business_date date;
update sales set business_date = acorn_pos_local_date(occurred_at) where business_date is null;
alter table sales alter column business_date set not null;

alter table ledger_entries add column if not exists business_date date;
update ledger_entries le set business_date = s.business_date
  from sales s where s.id = le.sale_id and le.business_date is null;
-- Rows with no sale (cash_variance sits at 23:59 local, so it resolves to its own date).
update ledger_entries set business_date = acorn_pos_local_date(occurred_at) where business_date is null;
alter table ledger_entries alter column business_date set not null;

alter table tabs add column if not exists business_date date;
update tabs set business_date = acorn_pos_local_date(opened_at) where business_date is null;
alter table tabs alter column business_date set not null;

alter table day_closes add column if not exists amended_at timestamptz;

-- ── Indexes for the business-day reads ───────────────────────────────────────
create index if not exists sales_business_date_idx          on sales (business_date);
create index if not exists ledger_entries_business_date_idx on ledger_entries (business_date, category);
create index if not exists tabs_status_business_date_idx    on tabs (status, business_date);
create index if not exists day_closes_closed_at_idx         on day_closes (closed_at);

-- ── RLS: enabled, no policies (all access is server-side on the service role) ─
alter table acorn_pos_settings enable row level security;
alter table menu_sections      enable row level security;
alter table products           enable row level security;
alter table sales              enable row level security;
alter table tabs               enable row level security;
alter table tab_items          enable row level security;
alter table sale_lines         enable row level security;
alter table ledger_entries     enable row level security;
alter table day_closes         enable row level security;

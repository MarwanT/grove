-- Phase 2.5: bakes, recipe/type default pricing, customer subscriptions.
--
-- Apply once. Idempotent (uses `create table if not exists` /
-- `add column if not exists`).

-- ── Bakes ─────────────────────────────────────────────────────────────────────
create table if not exists bakes (
  id                  uuid primary key default gen_random_uuid(),
  bake_number         integer not null unique,
  status              text not null default 'planning'
                        check (status in ('planning','in_progress','done','cancelled')),
  planned_prep_at     date,
  planned_knead_at    date,
  planned_bake_at     date not null,
  planned_delivery_at date,
  note                text,
  created_at          timestamptz default now()
);

alter table breads
  add column if not exists bake_id uuid references bakes on delete set null;

create index if not exists breads_bake_id_idx on breads (bake_id);

-- ── Recipe + type default pricing ────────────────────────────────────────────
alter table recipes
  add column if not exists default_price numeric check (default_price >= 0);

create table if not exists bread_type_defaults (
  type          text primary key check (type in ('Loaf','Pita','Babka')),
  default_price numeric check (default_price >= 0)
);

insert into bread_type_defaults (type, default_price) values
  ('Loaf',  9.00),
  ('Pita',  5.00),
  ('Babka', 12.00)
on conflict (type) do nothing;

-- ── Customer subscriptions (multi-line) ──────────────────────────────────────
create table if not exists customer_subscriptions (
  id                           uuid primary key default gen_random_uuid(),
  customer_id                  uuid not null references customers on delete cascade,
  default_type                 text not null default 'Loaf'
                                 check (default_type in ('Loaf','Pita','Babka')),
  default_flour_composition_id uuid references flour_compositions on delete set null,
  default_recipe_id            uuid references recipes on delete set null,
  default_quantity             integer not null default 1 check (default_quantity > 0),
  active                       boolean not null default true,
  note                         text,
  created_at                   timestamptz default now()
);

create index if not exists customer_subs_customer_idx
  on customer_subscriptions (customer_id) where active;

-- ── RLS (mirror existing pattern: authenticated users get full access) ───────
alter table bakes                  enable row level security;
alter table bread_type_defaults    enable row level security;
alter table customer_subscriptions enable row level security;

drop policy if exists "authenticated_full_access" on bakes;
drop policy if exists "authenticated_full_access" on bread_type_defaults;
drop policy if exists "authenticated_full_access" on customer_subscriptions;

create policy "authenticated_full_access" on bakes
  for all using (auth.role() = 'authenticated');
create policy "authenticated_full_access" on bread_type_defaults
  for all using (auth.role() = 'authenticated');
create policy "authenticated_full_access" on customer_subscriptions
  for all using (auth.role() = 'authenticated');

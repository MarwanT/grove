-- Phase 2.9: cost + personnel model.
--
-- Adds the structure needed to track who kneaded and baked each bread,
-- snapshot their per-loaf pay at creation, and track non-personnel
-- overheads (Gas, etc.) separately. Apply once via Supabase SQL editor.
--
-- Backwards-compat: `breads.baker_id` is dropped — historical breads
-- show no kneader/baker on the detail page (deliberate trade-off,
-- documented in CLAUDE.md). Payroll begins from app-created breads
-- after this ships.

-- ── 1. Per-baker pay-rate overrides ──────────────────────────────────────────
alter table bakers
  add column if not exists knead_pay_per_loaf numeric check (knead_pay_per_loaf >= 0),
  add column if not exists bake_pay_per_loaf  numeric check (bake_pay_per_loaf  >= 0);

-- ── 2. Order-taker on orders ─────────────────────────────────────────────────
alter table orders
  add column if not exists taken_by uuid references auth.users on delete set null;

-- ── 3. additional_costs gains `displayed` + `role` ───────────────────────────
alter table additional_costs
  add column if not exists displayed boolean not null default true,
  add column if not exists role      text    not null default 'overhead'
    check (role in ('overhead','kneader','baker','order_taker'));

-- Update the existing Gas row + seed the two personnel defaults.
update additional_costs set displayed = true, role = 'overhead'
  where lower(label) = 'gas';

insert into additional_costs (label, amount_per_loaf, displayed, role) values
  ('Kneading fee', 1.00, false, 'kneader'),
  ('Baking fee',   1.00, false, 'baker')
on conflict do nothing;

-- ── 4. bread_workers — per-person snapshots of who did what ──────────────────
create table if not exists bread_workers (
  id          uuid primary key default gen_random_uuid(),
  bread_id    uuid not null references breads on delete cascade,
  worker_id   uuid not null references auth.users on delete restrict,
  role        text not null check (role in ('kneader','baker')),
  amount_usd  numeric not null check (amount_usd >= 0),
  created_at  timestamptz default now(),
  unique (bread_id, worker_id, role)
);

create index if not exists bread_workers_bread_idx  on bread_workers (bread_id);
create index if not exists bread_workers_worker_idx on bread_workers (worker_id);

-- ── 5. bread_overheads — Gas-like costs, no beneficiary ──────────────────────
create table if not exists bread_overheads (
  id         uuid primary key default gen_random_uuid(),
  bread_id   uuid not null references breads on delete cascade,
  label      text not null,
  cost_usd   numeric not null check (cost_usd >= 0),
  displayed  boolean not null,
  created_at timestamptz default now()
);

create index if not exists bread_overheads_bread_idx on bread_overheads (bread_id);

-- ── 6. Drop the now-misleading single baker_id on breads ─────────────────────
-- Historical breads currently have baker_id set; we deliberately skip
-- back-filling bread_workers for them (decision logged 2026-06-01).
alter table breads drop column if exists baker_id;

-- ── 7. RLS for the new tables (mirrors existing pattern) ─────────────────────
alter table bread_workers   enable row level security;
alter table bread_overheads enable row level security;

drop policy if exists "authenticated_full_access" on bread_workers;
drop policy if exists "authenticated_full_access" on bread_overheads;

create policy "authenticated_full_access" on bread_workers
  for all using (auth.role() = 'authenticated')
  with check (auth.role() = 'authenticated');

create policy "authenticated_full_access" on bread_overheads
  for all using (auth.role() = 'authenticated')
  with check (auth.role() = 'authenticated');

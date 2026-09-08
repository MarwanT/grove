-- ── Table tabs: open a table, add items, checkout → one sale (2026-07-29) ─────
--
-- A dine-in running order. Distinct from `orders` (pre-order demand + bake
-- reservation) and from a `sale` (the ledger record) — a tab is labeled by table
-- or guest name, has no customer, and never touches the reservation code. Items
-- are freely added/removed while open; checkout posts ONE sale via the hardened
-- record_sale path and closes the tab.

create table if not exists tabs (
  id         uuid primary key default gen_random_uuid(),
  label      text not null,                                    -- table number or a guest's name
  status     text not null default 'open' check (status in ('open','closed','void')),
  note       text,
  sale_id    uuid references sales on delete set null,         -- set at checkout
  opened_at  timestamptz not null default now(),
  closed_at  timestamptz,
  created_at timestamptz default now()
);
create index if not exists tabs_open_idx on tabs (status, opened_at);

create table if not exists tab_items (
  id             uuid primary key default gen_random_uuid(),
  tab_id         uuid not null references tabs     on delete cascade,
  product_id     uuid not null references products on delete restrict,
  qty            numeric not null check (qty > 0),
  unit_price_usd numeric check (unit_price_usd >= 0),
  created_at     timestamptz default now(),
  unique (tab_id, product_id)                                  -- one line per product; add increments
);
create index if not exists tab_items_tab_idx on tab_items (tab_id);

-- Checkout: post ONE sale for the tab's items and close it, atomically. Reuses the
-- hardened record_sale (order_id null = plain walk-in path: sale + sale_lines +
-- produced-only pool decrement + sale_revenue ledger). Idempotent — a retry on an
-- already-closed tab returns its recorded sale without re-posting.
create or replace function checkout_tab(p_tab_id uuid, p_sale jsonb, p_lines jsonb) returns uuid
language plpgsql as $$
declare
  v_status  text;
  v_sale_id uuid;
begin
  select status, sale_id into v_status, v_sale_id from tabs where id = p_tab_id for update;
  if v_status is null then
    raise exception 'Tab % not found', p_tab_id;
  end if;
  if v_status <> 'open' then
    return v_sale_id;   -- already closed/void: idempotent no-op
  end if;
  v_sale_id := record_sale(p_sale, p_lines);
  update tabs set status = 'closed', closed_at = now(), sale_id = v_sale_id where id = p_tab_id;
  return v_sale_id;
end $$;

-- RLS: same blanket authenticated policy as every table. Drop-then-create so a re-run is safe.
alter table tabs      enable row level security;
alter table tab_items enable row level security;
drop policy if exists "authenticated_full_access" on tabs;
create policy "authenticated_full_access" on tabs
  for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');
drop policy if exists "authenticated_full_access" on tab_items;
create policy "authenticated_full_access" on tab_items
  for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

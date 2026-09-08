-- ── Phase A · Slice 1 — Finished-goods stock pool ────────────────────────────
--
-- The Inventory spine's finished-goods half. On-hand is DERIVED (SUM of signed
-- movements), never a stored counter — the same discipline as ingredient stock
-- (getCurrentStock over receipt_items) and the ingredient_prices view.
--
--   + production   (a bake adds N of a product to the pool)        — slice 2
--   − sale         (a walk-in POS sale draws from the pool)         — slice 3
--   − handover     (an order handover draws from the same pool)     — slice 3
--   ± adjustment   (manual count correction / shrinkage)            — THIS slice
--
-- In slice 1 the only writer is manual adjustment, which establishes the
-- append-only movements pattern (and the single-writer domain module) before
-- production and POS become writers.

create table product_movements (
  id          uuid primary key default gen_random_uuid(),   -- client-gen for POS rows later (idempotency)
  product_id  uuid not null references products on delete restrict,
  qty         numeric not null,                              -- signed: + adds, − draws
  reason      text not null check (reason in ('production','sale','handover','adjustment')),
  bake_id     uuid references bakes  on delete set null,     -- provenance, filled by later slices
  order_id    uuid references orders on delete set null,
  note        text,
  occurred_at timestamptz not null default now(),
  created_at  timestamptz default now()
);

create index product_movements_product_idx on product_movements (product_id);

-- Derived on-hand per product (mirror of getCurrentStock, exposed as a view).
create view product_stock as
  select p.id as product_id, p.name, p.cost_class,
         coalesce(sum(m.qty), 0) as on_hand
  from products p
  left join product_movements m on m.product_id = p.id
  group by p.id, p.name, p.cost_class;

-- ── record_stock_adjustment: one manual movement row ─────────────────────────
create or replace function record_stock_adjustment(
  p_product_id uuid,
  p_qty        numeric,
  p_note       text
) returns uuid
language plpgsql
as $$
declare
  v_id uuid;
begin
  insert into product_movements (product_id, qty, reason, note)
  values (p_product_id, p_qty, 'adjustment', nullif(p_note, ''))
  returning id into v_id;
  return v_id;
end $$;

-- ── RLS ──────────────────────────────────────────────────────────────────────
alter table product_movements enable row level security;
create policy "authenticated_full_access" on product_movements
  for all using (auth.role() = 'authenticated')
  with check (auth.role() = 'authenticated');

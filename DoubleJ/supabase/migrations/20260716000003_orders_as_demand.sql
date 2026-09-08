-- ── Phase A · Slice 3 — Orders as demand + bake reconciliation ────────────────
--
-- An order becomes product DEMAND: "this customer wants 4 Olive + 2 Plain".
-- Demand lines live in `order_items` on the existing `orders` header (reusing
-- customer / delivery_address / delivered_at / paid / cancelled_at). A demand
-- order carries order_items and NO breads; a legacy order carries breads and no
-- order_items — disjoint by convention (like bake_items vs breads), not by a DB
-- constraint. Query code keeps the two apart.
--
-- Planning-only: NOTHING here writes product_movements. The "what to bake" board
-- reconciles Σ open demand − on-hand − in-production. Selling/handover (pool
-- decrement + revenue + fulfilled_qty) lands in Slice 4.

create table order_items (
  id             uuid primary key default gen_random_uuid(),
  order_id       uuid not null references orders   on delete cascade,
  product_id     uuid not null references products on delete restrict,
  qty            numeric not null check (qty > 0),
  unit_price_usd numeric check (unit_price_usd >= 0),          -- snapshot of products.retail_price at add; editable
  fulfilled_qty  numeric not null default 0 check (fulfilled_qty >= 0),  -- stays 0 in Slice 3; Slice 4 fulfillment sets it
  created_at     timestamptz default now(),
  unique (order_id, product_id)
);

create index order_items_order_idx   on order_items (order_id);
create index order_items_product_idx on order_items (product_id);   -- demand-by-product aggregation

-- Optional "needed by" date on the order (nullable; legacy orders leave it null).
alter table orders add column needed_by date;

-- Subscriptions gain a product mapping so a sub line can generate an order_item.
-- Keep the legacy recipe/flour/type columns (the old wizard still uses them).
alter table customer_subscriptions add column default_product_id uuid references products on delete set null;

-- ── create_demand_order: atomic order header + product demand lines ───────────
create or replace function create_demand_order(p_order jsonb, p_items jsonb) returns uuid
language plpgsql as $$
declare v_order_id uuid;
begin
  insert into orders (customer_id, taken_by, needed_by, delivery_address, note)
  values (
    nullif(p_order->>'customer_id', '')::uuid,
    nullif(p_order->>'taken_by', '')::uuid,
    nullif(p_order->>'needed_by', '')::date,
    nullif(p_order->>'delivery_address', ''),
    nullif(p_order->>'note', '')
  )
  returning id into v_order_id;

  if p_items is not null and jsonb_array_length(p_items) > 0 then
    insert into order_items (order_id, product_id, qty, unit_price_usd)
    select v_order_id,
      (it.value->>'product_id')::uuid,
      coalesce(nullif(it.value->>'qty', '')::numeric, 0),
      nullif(it.value->>'unit_price_usd', '')::numeric
    from jsonb_array_elements(p_items) it;
  end if;

  return v_order_id;
end $$;

-- ── replace_order_items: edit demand lines ────────────────────────────────────
-- Refuses if any line is already (partially) fulfilled (returns the fulfilled-line
-- count → 409), else delete+reinsert. In Slice 3 fulfilled_qty is always 0, so this
-- always replaces — the lock is forward-safety for Slice 4.
create or replace function replace_order_items(p_order_id uuid, p_items jsonb) returns integer
language plpgsql as $$
declare v_fulfilled integer;
begin
  select count(*) into v_fulfilled from order_items where order_id = p_order_id and fulfilled_qty > 0;
  if v_fulfilled > 0 then return v_fulfilled; end if;

  delete from order_items where order_id = p_order_id;
  if p_items is not null and jsonb_array_length(p_items) > 0 then
    insert into order_items (order_id, product_id, qty, unit_price_usd)
    select p_order_id, (it.value->>'product_id')::uuid,
      coalesce(nullif(it.value->>'qty', '')::numeric, 0),
      nullif(it.value->>'unit_price_usd', '')::numeric
    from jsonb_array_elements(p_items) it;
  end if;
  return 0;
end $$;

-- ── pull_subscriptions_into_demand: one demand order per reviewed sub group ────
-- p_orders = [{customer_id, taken_by, needed_by, items:[{product_id, qty, unit_price_usd}]}].
-- Skips groups with no items. Returns the number of demand orders created.
create or replace function pull_subscriptions_into_demand(p_orders jsonb) returns integer
language plpgsql as $$
declare
  ord jsonb;
  v_order_id uuid;
  v_count integer := 0;
begin
  for ord in select value from jsonb_array_elements(p_orders) loop
    if ord->'items' is null or jsonb_array_length(ord->'items') = 0 then
      continue;
    end if;

    insert into orders (customer_id, taken_by, needed_by, note)
    values (
      nullif(ord->>'customer_id', '')::uuid,
      nullif(ord->>'taken_by', '')::uuid,
      nullif(ord->>'needed_by', '')::date,
      nullif(ord->>'note', '')
    )
    returning id into v_order_id;

    insert into order_items (order_id, product_id, qty, unit_price_usd)
    select v_order_id, (it.value->>'product_id')::uuid,
      coalesce(nullif(it.value->>'qty', '')::numeric, 0),
      nullif(it.value->>'unit_price_usd', '')::numeric
    from jsonb_array_elements(ord->'items') it;

    v_count := v_count + 1;
  end loop;
  return v_count;
end $$;

-- ── RLS ──────────────────────────────────────────────────────────────────────
alter table order_items enable row level security;
create policy "authenticated_full_access" on order_items
  for all using (auth.role() = 'authenticated')
  with check (auth.role() = 'authenticated');

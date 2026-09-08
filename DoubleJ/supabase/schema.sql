-- Mallool — Make & Bake database schema
-- Apply via Supabase SQL editor or: supabase db reset

-- Auto-increment sequences for the human-readable number columns.
-- Inserts in app code omit these columns; the default picks the next
-- value atomically (no max+1 race). Declared up front so the table
-- defaults that reference them resolve.
create sequence if not exists orders_order_number_seq;
create sequence if not exists bakes_bake_number_seq;
create sequence if not exists flour_compositions_code_seq;
create sequence if not exists recipes_code_seq;
create sequence if not exists customers_code_seq;
create sequence if not exists stores_code_seq;
create sequence if not exists receipts_no_seq;
create sequence if not exists products_code_seq;
create sequence if not exists menu_sections_code_seq;

-- ── Customers ─────────────────────────────────────────────────────────────────
-- `kind` tags the customer relationship:
--   individual — a normal paying customer (default)
--   internal   — Mallool itself; items owned here are inventory pending sale
--                or consumed by the bakery for promo/testing
--   wholesale  — a point-of-sale partner (grocery store etc.)
--   staff      — a baker eating what they baked; no revenue but cost is real
-- `code` is a stable user-visible identifier (#N) so renames don't lose
-- the handle. `archived_at` + `merged_into` together support the merge
-- primitive — the source row stays as a tombstone pointing at the
-- canonical target so orders / subscriptions can be re-targeted
-- without losing history.
create table if not exists customers (
  id          uuid primary key default gen_random_uuid(),
  code        integer not null unique default nextval('customers_code_seq'),
  name        text not null,
  phone       text,
  email       text,
  address     text,
  notes       text,
  kind        text not null default 'individual'
                check (kind in ('individual','internal','wholesale','staff')),
  archived_at timestamptz,
  merged_into uuid references customers(id) on delete set null,
  created_at  timestamptz default now()
);

-- ── Ingredients ───────────────────────────────────────────────────────────────
create table if not exists ingredients (
  id                    uuid primary key default gen_random_uuid(),
  name                  text not null unique,
  low_stock_threshold_g numeric check (low_stock_threshold_g >= 0)
);

-- ── Flour compositions ────────────────────────────────────────────────────────
-- `code` is a stable user-visible identifier (#5). Names can be edited;
-- the code never changes. `archived_at` soft-deletes — pickers hide
-- archived rows, history keeps its references.
create table if not exists flour_compositions (
  id          uuid primary key default gen_random_uuid(),
  code        integer not null unique default nextval('flour_compositions_code_seq'),
  name        text not null unique,
  archived_at timestamptz
);

create table if not exists flour_composition_parts (
  flour_composition_id uuid not null references flour_compositions on delete cascade,
  ingredient_id        uuid not null references ingredients on delete cascade,
  grams                numeric not null check (grams >= 0),
  primary key (flour_composition_id, ingredient_id)
);

-- ── Recipes (inclusions — no flour) ───────────────────────────────────────────
-- `wholesale_price` is the per-loaf price for `wholesale`-kind customers
-- (POSes). On a fresh install it backfills from default_price; per-wholesaler
-- price lists are out of scope for now.
create table if not exists recipes (
  id              uuid primary key default gen_random_uuid(),
  code            integer not null unique default nextval('recipes_code_seq'),
  name            text not null unique,
  default_price   numeric check (default_price   >= 0),
  wholesale_price numeric check (wholesale_price >= 0),
  archived_at     timestamptz
);

create table if not exists recipe_parts (
  recipe_id     uuid not null references recipes on delete cascade,
  ingredient_id uuid not null references ingredients on delete cascade,
  grams         numeric not null check (grams >= 0),
  primary key (recipe_id, ingredient_id)
);

-- Whole-set replace for both parts lists. The API routes call these by name
-- (lib/queries/*, /api/recipes/[id], /api/flour-compositions/[id]) and were missing
-- from this file entirely, so a rebuilt database 404'd on every parts save.
--
-- No "in-use" lock any more (20260609000002): cost + grams are snapshotted onto the
-- consuming row at creation, so editing a parts list only affects future ones. The
-- `integer` return is kept for callers that still destructure it; it is always 0.
create or replace function replace_recipe_parts(
  p_recipe_id uuid,
  p_parts     jsonb
) returns integer
language plpgsql
as $$
begin
  delete from recipe_parts where recipe_id = p_recipe_id;

  if jsonb_array_length(p_parts) > 0 then
    insert into recipe_parts (recipe_id, ingredient_id, grams)
    select p_recipe_id,
           (p.value->>'ingredient_id')::uuid,
           (p.value->>'grams')::numeric
    from jsonb_array_elements(p_parts) p;
  end if;

  return 0;
end $$;

create or replace function replace_flour_composition_parts(
  p_flour_composition_id uuid,
  p_parts                jsonb
) returns integer
language plpgsql
as $$
begin
  delete from flour_composition_parts where flour_composition_id = p_flour_composition_id;

  if jsonb_array_length(p_parts) > 0 then
    insert into flour_composition_parts (flour_composition_id, ingredient_id, grams)
    select p_flour_composition_id,
           (p.value->>'ingredient_id')::uuid,
           (p.value->>'grams')::numeric
    from jsonb_array_elements(p_parts) p;
  end if;

  return 0;
end $$;

-- ── Stores (suppliers) ────────────────────────────────────────────────────────
-- Sequence-driven immutable `code` (#N) + nullable `archived_at` soft-delete,
-- same pattern as recipes/customers. Pickers hide archived rows.
create table if not exists stores (
  id          uuid primary key default gen_random_uuid(),
  code        integer not null unique default nextval('stores_code_seq'),
  name        text not null unique,
  archived_at timestamptz
);

-- ── Menu sections (POS grouping) ──────────────────────────────────────────────
-- Managed, ordered list of café-menu sections (Sandwiches, Pizzas, Loaves…).
-- Products reference one by FK; the POS groups by section in `sort_order`. Same
-- sequence-coded + archived_at pattern as stores/recipes; pickers hide archived.
create table if not exists menu_sections (
  id          uuid primary key default gen_random_uuid(),
  code        integer not null unique default nextval('menu_sections_code_seq'),
  name        text not null unique,
  sort_order  integer not null default 0,
  archived_at timestamptz,
  created_at  timestamptz default now()
);
create index if not exists menu_sections_sort_idx on menu_sections (sort_order, name);

-- ── Receipts (store bills) ────────────────────────────────────────────────────
-- One row per store visit. `receipt_no` is sequence-driven. Currency + rate
-- live on the header (one trip = one currency at one rate); `usd_lbp_rate` is
-- required iff currency = 'lbp' (enforced in the service/RPC).
create table if not exists receipts (
  id           uuid primary key default gen_random_uuid(),
  receipt_no   integer not null unique default nextval('receipts_no_seq'),
  store_id     uuid not null references stores on delete restrict,
  purchased_at date not null,
  currency     text not null default 'usd' check (currency in ('usd','lbp')),
  usd_lbp_rate numeric check (usd_lbp_rate > 0),
  note         text,
  created_at   timestamptz default now()
);

-- ── Receipt line items ────────────────────────────────────────────────────────
-- A line is one of two kinds:
--   'ingredient' — feeds stock + $/g cost: needs ingredient_id + weight_g.
--   'supply'     — a pure expense (utensils, tools, packaging): a description +
--                  quantity + price, with no grams and no stock. Excluded from
--                  getCurrentStock / ingredient_prices because ingredient_id is
--                  null on these rows.
-- `total_price_usd` is always stored (currency-agnostic for the derived
-- view/stock); `line_price_lbp` is audit-only.
create table if not exists receipt_items (
  id              uuid primary key default gen_random_uuid(),
  receipt_id      uuid not null references receipts on delete cascade,
  kind            text not null default 'ingredient' check (kind in ('ingredient','supply')),
  ingredient_id   uuid references ingredients on delete set null,
  description     text,
  brand           text,
  weight_g        numeric  check (weight_g > 0),
  quantity        integer  not null default 1 check (quantity > 0),
  remaining       integer  not null default 1 check (remaining >= 0),
  line_price_lbp  numeric,
  total_price_usd numeric  not null check (total_price_usd >= 0),
  -- ingredient lines need a weight; supply lines need a description. Kept off
  -- ingredient_id so the FK's ON DELETE SET NULL can't trip it.
  constraint receipt_items_kind_shape check (
    (kind = 'ingredient' and weight_g   is not null) or
    (kind = 'supply'     and description is not null)
  )
);

create index if not exists receipt_items_receipt_id_idx    on receipt_items (receipt_id);
create index if not exists receipt_items_ingredient_id_idx on receipt_items (ingredient_id);

-- Live price-per-gram per ingredient. Averaged across in-stock line items;
-- falls back to the most recent receipt when every line is depleted, so new
-- bread cost snapshots stay accurate through stock-outs. Ingredients with no
-- receipts at all return 0.
create or replace view ingredient_prices as
with in_stock_avg as (
  select
    ri.ingredient_id,
    avg(ri.total_price_usd / (ri.weight_g * ri.quantity)) as price_per_gram
  from receipt_items ri
  where ri.remaining > 0 and ri.ingredient_id is not null and ri.weight_g is not null
  group by ri.ingredient_id
),
latest_price as (
  select distinct on (ri.ingredient_id)
    ri.ingredient_id,
    ri.total_price_usd / (ri.weight_g * ri.quantity) as price_per_gram
  from receipt_items ri
  join receipts r on r.id = ri.receipt_id
  where ri.ingredient_id is not null and ri.weight_g is not null
  order by ri.ingredient_id, r.purchased_at desc, r.created_at desc
)
select
  i.id   as ingredient_id,
  i.name,
  coalesce(s.price_per_gram, l.price_per_gram, 0) as price_per_gram
from ingredients i
left join in_stock_avg s on s.ingredient_id = i.id
left join latest_price l on l.ingredient_id = i.id;

-- Atomic receipt creation — header + all line items in one transaction.
create or replace function create_receipt(
  p_receipt jsonb,
  p_items   jsonb
) returns uuid
language plpgsql
as $$
declare
  v_receipt_id uuid;
begin
  insert into receipts (store_id, purchased_at, currency, usd_lbp_rate, note)
  values (
    (p_receipt->>'store_id')::uuid,
    (p_receipt->>'purchased_at')::date,
    coalesce(p_receipt->>'currency', 'usd'),
    nullif(p_receipt->>'usd_lbp_rate', '')::numeric,
    nullif(p_receipt->>'note', '')
  )
  returning id into v_receipt_id;

  insert into receipt_items
    (receipt_id, kind, ingredient_id, description, brand,
     weight_g, quantity, remaining, line_price_lbp, total_price_usd)
  select
    v_receipt_id,
    coalesce(it.value->>'kind', 'ingredient'),
    nullif(it.value->>'ingredient_id', '')::uuid,
    nullif(it.value->>'description', ''),
    nullif(it.value->>'brand', ''),
    nullif(it.value->>'weight_g', '')::numeric,
    (it.value->>'quantity')::integer,
    (it.value->>'remaining')::integer,
    nullif(it.value->>'line_price_lbp', '')::numeric,
    (it.value->>'total_price_usd')::numeric
  from jsonb_array_elements(p_items) it;

  return v_receipt_id;
end $$;

-- ── Additional per-unit costs (gas, kneading fee, baking fee, …) ─────────────
-- Summed into each produced product's per-unit overhead by the cost engine
-- (loadCostContext → overheadPerUnit). `displayed` is a legacy customer-facing
-- flag. `role` (overhead / kneader / baker / order_taker) tags who would earn the
-- cost — retained for a future payroll split, not consumed post-retirement.
create table if not exists additional_costs (
  id              uuid primary key default gen_random_uuid(),
  label           text not null,
  amount_per_loaf numeric not null check (amount_per_loaf >= 0),
  displayed       boolean not null default true,
  role            text not null default 'overhead'
                    check (role in ('overhead','kneader','baker','order_taker'))
);

-- ── Orders ────────────────────────────────────────────────────────────────────
create table if not exists orders (
  id               uuid primary key default gen_random_uuid(),
  order_number     integer not null unique default nextval('orders_order_number_seq'),
  customer_id      uuid references customers on delete set null,
  taken_by         uuid references auth.users on delete set null,
  ordered_at       timestamptz not null default now(),
  note             text,
  -- Per-order delivery address override. Null = use customer.address.
  delivery_address text,
  -- Order-level fulfillment + payment (P2.11). Delivery and payment are
  -- order events, not per-loaf events: a customer pays for an order, a
  -- baker delivers an order. (`paid`/`paid_at` predate the POS ledger and
  -- are unused by the demand/handover flow.)
  delivered_at timestamptz,
  paid         boolean not null default false,
  paid_at      timestamptz,
  cancelled_at timestamptz,
  -- Optional "needed by" date for product-demand orders (Slice 3). Null on legacy orders.
  needed_by    date,
  created_at   timestamptz default now()
);

-- ── Bakes (planning unit — one "baking session", typically every few days) ───
create table if not exists bakes (
  id                  uuid primary key default gen_random_uuid(),
  bake_number         integer not null unique default nextval('bakes_bake_number_seq'),
  status              text not null default 'planning'
                        check (status in ('planning','in_progress','done','cancelled')),
  planned_prep_at     date,
  planned_knead_at    date,
  planned_bake_at     date not null,
  planned_delivery_at date,
  note                text,
  created_at          timestamptz default now()
);

-- ── Customer subscriptions (multi-line per customer for weekly orders) ───────
create table if not exists customer_subscriptions (
  id                           uuid primary key default gen_random_uuid(),
  customer_id                  uuid not null references customers on delete cascade,
  default_type                 text not null default 'Loaf',
  default_flour_composition_id uuid references flour_compositions on delete set null,
  default_recipe_id            uuid references recipes on delete set null,
  default_quantity             integer not null default 1 check (default_quantity > 0),
  active                       boolean not null default true,
  note                         text,
  created_at                   timestamptz default now()
);

create index if not exists customer_subs_customer_idx
  on customer_subscriptions (customer_id) where active;

-- Consolidate a duplicate customer into the canonical one, atomically: apply the
-- caller's chosen field overwrites onto the target, retarget every order and
-- subscription, then archive the source with `merged_into` pointing at the target so
-- the row survives as an audit tombstone. Lives here because it spans customers +
-- orders + subscriptions; the Settings merge dialog calls it by name and a database
-- rebuilt from this file had no such function at all. Returns the moved counts so the
-- UI can hint "N subscriptions retargeted — review for duplicates".
--
-- `p_field_updates` is a JSONB object over {name, phone, notes, kind, email, address}:
-- a present key overwrites (INCLUDING an explicit null); an absent key leaves the
-- target as it was.
create or replace function merge_customers(
  p_source_id     uuid,
  p_target_id     uuid,
  p_field_updates jsonb
) returns table (orders_moved int, subs_moved int)
language plpgsql
as $$
declare
  v_source_archived timestamptz;
  v_target_archived timestamptz;
  v_orders_moved int;
  v_subs_moved   int;
begin
  if p_source_id = p_target_id then
    raise exception 'cannot merge customer into itself' using errcode = 'P0001';
  end if;

  select archived_at into v_source_archived from customers where id = p_source_id;
  if not found then
    raise exception 'source customer not found';
  end if;
  if v_source_archived is not null then
    raise exception 'source customer is already archived';
  end if;

  select archived_at into v_target_archived from customers where id = p_target_id;
  if not found then
    raise exception 'target customer not found';
  end if;
  if v_target_archived is not null then
    raise exception 'target customer is archived';
  end if;

  update customers c set
    name    = case when p_field_updates ? 'name'    then p_field_updates->>'name'    else c.name    end,
    phone   = case when p_field_updates ? 'phone'   then p_field_updates->>'phone'   else c.phone   end,
    notes   = case when p_field_updates ? 'notes'   then p_field_updates->>'notes'   else c.notes   end,
    kind    = case when p_field_updates ? 'kind'    then p_field_updates->>'kind'    else c.kind    end,
    email   = case when p_field_updates ? 'email'   then p_field_updates->>'email'   else c.email   end,
    address = case when p_field_updates ? 'address' then p_field_updates->>'address' else c.address end
  where c.id = p_target_id;

  with moved as (
    update orders set customer_id = p_target_id
    where customer_id = p_source_id
    returning 1
  )
  select count(*) into v_orders_moved from moved;

  with moved as (
    update customer_subscriptions set customer_id = p_target_id
    where customer_id = p_source_id
    returning 1
  )
  select count(*) into v_subs_moved from moved;

  update customers set
    archived_at = now(),
    merged_into = p_target_id
  where id = p_source_id;

  return query select v_orders_moved, v_subs_moved;
end $$;

-- ── Phase A · Slice 1 — Product catalog + finished-goods pool ─────────────────
-- Unified 3-class SKU catalog (produced / assembled / resale). `retail_price` is
-- the authoritative menu/POS price. See migrations 20260716000000/…0001.
create table if not exists products (
  id                   uuid primary key default gen_random_uuid(),
  code                 integer not null unique default nextval('products_code_seq'),
  name                 text not null unique,
  cost_class           text not null check (cost_class in ('produced','assembled','resale')),
  section_id           uuid references menu_sections on delete set null,   -- POS menu grouping
  menu_visible         boolean not null default true,                      -- false = building block, hidden from POS
  retail_price         numeric check (retail_price >= 0),
  recipe_id            uuid references recipes            on delete set null,
  flour_composition_id uuid references flour_compositions on delete set null,
  buy_price_usd        numeric check (buy_price_usd >= 0),
  labor_cost_usd       numeric not null default 0 check (labor_cost_usd >= 0),
  archived_at          timestamptz,
  created_at           timestamptz default now(),
  constraint products_class_shape check (
    (cost_class = 'resale'    and recipe_id is null and flour_composition_id is null) or
    (cost_class = 'assembled' and recipe_id is null and buy_price_usd is null)        or
    (cost_class = 'produced'  and buy_price_usd is null)
  )
);
create index if not exists products_section_idx on products (section_id);

-- Recursive bill-of-materials for assembled products (ingredient OR sub-product).
create table if not exists product_bom (
  id                   uuid primary key default gen_random_uuid(),
  product_id           uuid not null references products on delete cascade,
  component_kind       text not null check (component_kind in ('ingredient','product')),
  ingredient_id        uuid references ingredients on delete restrict,
  component_product_id uuid references products    on delete restrict,
  grams                numeric check (grams >= 0),
  quantity             numeric check (quantity >= 0),
  constraint bom_shape check (
    (component_kind = 'ingredient' and ingredient_id is not null and grams is not null
        and component_product_id is null) or
    (component_kind = 'product'    and component_product_id is not null and quantity is not null
        and ingredient_id is null)
  ),
  constraint bom_no_self check (component_product_id is distinct from product_id)
);
create index if not exists product_bom_product_idx on product_bom (product_id);

-- Finished-goods pool: append-only movements; on-hand is derived (SUM).
create table if not exists product_movements (
  id          uuid primary key default gen_random_uuid(),
  product_id  uuid not null references products on delete restrict,
  qty         numeric not null,
  reason      text not null check (reason in ('production','sale','handover','adjustment')),
  bake_id     uuid references bakes  on delete set null,
  order_id    uuid references orders on delete set null,
  note        text,
  occurred_at timestamptz not null default now(),
  created_at  timestamptz default now()
);
create index if not exists product_movements_product_idx on product_movements (product_id);

create or replace view product_stock as
  select p.id as product_id, p.name, p.cost_class,
         coalesce(sum(m.qty), 0) as on_hand
  from products p
  left join product_movements m on m.product_id = p.id
  group by p.id, p.name, p.cost_class;

create or replace function create_product(p_product jsonb, p_bom jsonb) returns uuid
language plpgsql as $$
declare v_product_id uuid;
begin
  insert into products
    (name, cost_class, section_id, menu_visible, retail_price,
     recipe_id, flour_composition_id, buy_price_usd, labor_cost_usd)
  values (
    p_product->>'name', p_product->>'cost_class',
    nullif(p_product->>'section_id', '')::uuid,
    coalesce(nullif(p_product->>'menu_visible', '')::boolean, true),
    nullif(p_product->>'retail_price', '')::numeric,
    nullif(p_product->>'recipe_id', '')::uuid,
    nullif(p_product->>'flour_composition_id', '')::uuid,
    nullif(p_product->>'buy_price_usd', '')::numeric,
    coalesce(nullif(p_product->>'labor_cost_usd', '')::numeric, 0)
  ) returning id into v_product_id;
  if p_bom is not null and jsonb_array_length(p_bom) > 0 then
    insert into product_bom (product_id, component_kind, ingredient_id, component_product_id, grams, quantity)
    select v_product_id, b.value->>'component_kind',
           nullif(b.value->>'ingredient_id', '')::uuid,
           nullif(b.value->>'component_product_id', '')::uuid,
           nullif(b.value->>'grams', '')::numeric,
           nullif(b.value->>'quantity', '')::numeric
    from jsonb_array_elements(p_bom) b;
  end if;
  return v_product_id;
end $$;

create or replace function replace_product_bom(p_product_id uuid, p_bom jsonb) returns integer
language plpgsql as $$
begin
  delete from product_bom where product_id = p_product_id;
  if p_bom is not null and jsonb_array_length(p_bom) > 0 then
    insert into product_bom (product_id, component_kind, ingredient_id, component_product_id, grams, quantity)
    select p_product_id, b.value->>'component_kind',
           nullif(b.value->>'ingredient_id', '')::uuid,
           nullif(b.value->>'component_product_id', '')::uuid,
           nullif(b.value->>'grams', '')::numeric,
           nullif(b.value->>'quantity', '')::numeric
    from jsonb_array_elements(p_bom) b;
  end if;
  return 0;
end $$;

create or replace function record_stock_adjustment(p_product_id uuid, p_qty numeric, p_note text) returns uuid
language plpgsql as $$
declare v_id uuid;
begin
  insert into product_movements (product_id, qty, reason, note)
  values (p_product_id, p_qty, 'adjustment', nullif(p_note, ''))
  returning id into v_id;
  return v_id;
end $$;

-- ── Phase A · Slice 2 — Production into the finished-goods pool ───────────────
-- Product-based bake plan/actual lines. The bake (dates/status) is the existing
-- `bakes` row. Recording production stocks the pool via product_movements(+) with
-- a per-batch cost snapshot. Produced products only; ingredient stock is NOT
-- decremented (cost snapshot only).
create table bake_items (
  id            uuid primary key default gen_random_uuid(),
  bake_id       uuid not null references bakes    on delete cascade,
  product_id    uuid not null references products on delete restrict,
  planned_qty   numeric not null default 0 check (planned_qty  >= 0),
  produced_qty  numeric not null default 0 check (produced_qty >= 0),
  ingredient_cost_usd numeric check (ingredient_cost_usd >= 0),
  overhead_cost_usd   numeric check (overhead_cost_usd   >= 0),
  labor_cost_usd      numeric check (labor_cost_usd      >= 0),
  unit_cost_usd       numeric check (unit_cost_usd       >= 0),
  produced_at   timestamptz,
  created_at    timestamptz default now(),
  unique (bake_id, product_id)
);
create index bake_items_bake_idx on bake_items (bake_id);

create or replace function plan_bake(p_bake jsonb, p_items jsonb) returns uuid
language plpgsql as $$
declare v_bake_id uuid;
begin
  insert into bakes
    (status, planned_prep_at, planned_knead_at, planned_bake_at, planned_delivery_at, note)
  values (
    'planning',
    nullif(p_bake->>'planned_prep_at',     '')::date,
    nullif(p_bake->>'planned_knead_at',    '')::date,
    (p_bake->>'planned_bake_at')::date,
    nullif(p_bake->>'planned_delivery_at', '')::date,
    nullif(p_bake->>'note', '')
  )
  returning id into v_bake_id;

  if p_items is not null and jsonb_array_length(p_items) > 0 then
    insert into bake_items (bake_id, product_id, planned_qty)
    select v_bake_id, (it.value->>'product_id')::uuid,
           coalesce(nullif(it.value->>'planned_qty', '')::numeric, 0)
    from jsonb_array_elements(p_items) it;
  end if;
  return v_bake_id;
end $$;

create or replace function replace_bake_items(p_bake_id uuid, p_items jsonb) returns integer
language plpgsql as $$
declare v_produced integer;
begin
  select count(*) into v_produced from bake_items where bake_id = p_bake_id and produced_qty > 0;
  if v_produced > 0 then return v_produced; end if;

  delete from bake_items where bake_id = p_bake_id;
  if p_items is not null and jsonb_array_length(p_items) > 0 then
    insert into bake_items (bake_id, product_id, planned_qty)
    select p_bake_id, (it.value->>'product_id')::uuid,
           coalesce(nullif(it.value->>'planned_qty', '')::numeric, 0)
    from jsonb_array_elements(p_items) it;
  end if;
  return 0;
end $$;

-- Idempotency ledger for production runs (see 20260717000001_review_hardening).
create table production_runs (
  id         uuid primary key,                                 -- client-generated idempotency key
  bake_id    uuid not null references bakes on delete cascade,
  created_at timestamptz not null default now()
);

-- Idempotent on the client run id + refuses a cancelled bake. A replay with the
-- same p_run_id inserts 0 rows into production_runs and early-returns, so the
-- pool + cost snapshot can't be double-stocked by a double-tap or a retry.
create or replace function record_bake_production(p_bake_id uuid, p_run_id uuid, p_items jsonb) returns integer
language plpgsql as $$
declare
  rec jsonb; v_item_id uuid; v_delta numeric; v_ing numeric; v_over numeric;
  v_labor numeric; v_at timestamptz; v_product uuid; v_count integer := 0;
  v_status text; v_rows integer;
begin
  if (select status from bakes where id = p_bake_id) = 'cancelled' then
    return 0;
  end if;

  insert into production_runs (id, bake_id) values (p_run_id, p_bake_id)
  on conflict (id) do nothing;
  get diagnostics v_rows = row_count;
  if v_rows = 0 then
    return 0;   -- already recorded this run — do not re-stock
  end if;

  for rec in select value from jsonb_array_elements(p_items) loop
    v_delta := coalesce(nullif(rec->>'produced_qty', '')::numeric, 0);
    if v_delta <= 0 then continue; end if;

    v_item_id := (rec->>'bake_item_id')::uuid;
    v_ing   := coalesce(nullif(rec->>'ingredient_cost_usd', '')::numeric, 0);
    v_over  := coalesce(nullif(rec->>'overhead_cost_usd',   '')::numeric, 0);
    v_labor := coalesce(nullif(rec->>'labor_cost_usd',      '')::numeric, 0);
    v_at    := coalesce(nullif(rec->>'produced_at', '')::timestamptz, now());

    update bake_items set
      produced_qty        = produced_qty + v_delta,
      ingredient_cost_usd = coalesce(ingredient_cost_usd, 0) + v_ing,
      overhead_cost_usd   = coalesce(overhead_cost_usd,   0) + v_over,
      labor_cost_usd      = coalesce(labor_cost_usd,      0) + v_labor,
      unit_cost_usd       = (coalesce(ingredient_cost_usd, 0) + v_ing
                           + coalesce(overhead_cost_usd,   0) + v_over
                           + coalesce(labor_cost_usd,      0) + v_labor)
                          / (produced_qty + v_delta),
      produced_at         = v_at
    where id = v_item_id and bake_id = p_bake_id
    returning product_id into v_product;

    if v_product is null then continue; end if;

    insert into product_movements (product_id, qty, reason, bake_id, occurred_at)
    values (v_product, v_delta, 'production', p_bake_id, v_at);
    v_count := v_count + 1;
  end loop;

  if not exists (select 1 from bake_items where bake_id = p_bake_id and produced_qty > 0) then
    v_status := 'planning';
  elsif exists (select 1 from bake_items where bake_id = p_bake_id and produced_qty < planned_qty) then
    v_status := 'in_progress';
  else
    v_status := 'done';
  end if;
  update bakes set status = v_status where id = p_bake_id and status <> 'cancelled';
  return v_count;
end $$;

-- ── Phase A · Slice 3 — Orders as demand + bake reconciliation ────────────────
-- Product demand lines on the existing `orders` header. A demand order carries
-- order_items; any pre-retirement legacy order shell simply has none, so the
-- `order_items!inner` reads exclude it. Planning-only: nothing here writes
-- product_movements — the board reconciles Σ open demand − on-hand − in-production;
-- fulfillment (pool decrement + fulfilled_qty) lands in Slice 4.
create table order_items (
  id             uuid primary key default gen_random_uuid(),
  order_id       uuid not null references orders   on delete cascade,
  product_id     uuid not null references products on delete restrict,
  qty            numeric not null check (qty > 0),
  unit_price_usd numeric check (unit_price_usd >= 0),
  fulfilled_qty  numeric not null default 0 check (fulfilled_qty >= 0),
  missing_qty    numeric not null default 0 check (missing_qty >= 0),   -- unfulfilled (Phase 2)
  created_at     timestamptz default now(),
  unique (order_id, product_id),
  constraint order_items_qty_accounting check (fulfilled_qty + missing_qty <= qty)
);
create index order_items_order_idx   on order_items (order_id);
create index order_items_product_idx on order_items (product_id);

-- Subscriptions gain a product mapping (added here so it follows the products table).
alter table customer_subscriptions add column if not exists default_product_id uuid references products on delete set null;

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
    select v_order_id, (it.value->>'product_id')::uuid,
      coalesce(nullif(it.value->>'qty', '')::numeric, 0),
      nullif(it.value->>'unit_price_usd', '')::numeric
    from jsonb_array_elements(p_items) it;
  end if;
  return v_order_id;
end $$;

-- Locks line edits once any line is fulfilled OR marked missing (both are records
-- that a re-insert would silently wipe). Returns the locked-line count (→ 409).
create or replace function replace_order_items(p_order_id uuid, p_items jsonb) returns integer
language plpgsql as $$
declare v_locked integer;
begin
  select count(*) into v_locked
  from order_items where order_id = p_order_id and (fulfilled_qty > 0 or missing_qty > 0);
  if v_locked > 0 then return v_locked; end if;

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

-- Set "missing" on one order's lines, capped so fulfilled_qty + missing_qty <= qty.
-- Returns rows MATCHED (not quantity written): the service compares it to the lines it
-- sent — a shortfall means an id no longer belongs to this order (re-minted by an edit
-- on another device) and surfaces as "this order changed — reload", never ok:true.
-- The up-front ordered lock mirrors record_sale's sweep so the two can't deadlock on
-- opposite line orders. Deliberately NOT guarded on order state — writing off lines is
-- bookkeeping, not money; the UI gates it.
create or replace function mark_order_items_missing(p_order_id uuid, p_lines jsonb) returns integer
language plpgsql as $$
declare rec jsonb; v_item uuid; v_add numeric; v_count integer := 0;
begin
  perform 1 from order_items where order_id = p_order_id order by product_id for update;
  for rec in select value from jsonb_array_elements(p_lines) loop
    v_item := (rec->>'order_item_id')::uuid;
    v_add  := coalesce(nullif(rec->>'qty', '')::numeric, 0);
    if v_add <= 0 then continue; end if;
    update order_items
      set missing_qty = least(qty - fulfilled_qty, missing_qty + v_add)
      where id = v_item and order_id = p_order_id;
    if found then v_count := v_count + 1; end if;
  end loop;
  return v_count;
end $$;

-- The decrement mirror — the exit mark_order_items_missing never had (round 22 m2: a
-- write-off locked Edit/Cancel/handover with no undo anywhere). Floor clamp at 0 (the
-- `missing_qty >= 0` check); the accounting check fulfilled+missing <= qty is the
-- ceiling and cannot be violated by a decrement. Same count contract as mark.
create or replace function unmark_order_items_missing(p_order_id uuid, p_lines jsonb) returns integer
language plpgsql as $$
declare rec jsonb; v_item uuid; v_sub numeric; v_count integer := 0;
begin
  perform 1 from order_items where order_id = p_order_id order by product_id for update;
  for rec in select value from jsonb_array_elements(p_lines) loop
    v_item := (rec->>'order_item_id')::uuid;
    v_sub  := coalesce(nullif(rec->>'qty', '')::numeric, 0);
    if v_sub <= 0 then continue; end if;
    update order_items
      set missing_qty = greatest(missing_qty - v_sub, 0)
      where id = v_item and order_id = p_order_id;
    if found then v_count := v_count + 1; end if;
  end loop;
  return v_count;
end $$;

-- The order lifecycle, owned by the server (round 22 m1: cancel/deliver/handover
-- exclusion lived only in one device's React render). Locks the orders row — the same
-- first lock record_sale's handover branch takes, so a Cancel and a handover serialize
-- to one winner and one clean verdict. Nulls leave a flag untouched. Preconditions:
--   cancel      requires not delivered  (ORDER_DELIVERED)
--   deliver     requires not cancelled  (ORDER_CANCELLED)
--   un-deliver  requires nothing fulfilled (ORDER_HANDED_OVER — a real handover moved
--               stock + revenue; nulling delivered_at would strand them)
--   un-cancel   has NO precondition ON PURPOSE: it is the only exit for any legacy
--               delivered+cancelled anomaly row — the healing path.
-- A PARTIAL handover followed by Cancel is allowed and meaningful: the remainder is
-- cancelled, the fulfilled lines and their sale stay booked.
create or replace function update_order_lifecycle(p_order_id uuid, p_delivered boolean, p_cancelled boolean) returns void
language plpgsql as $$
declare v_delivered timestamptz; v_cancelled timestamptz;
begin
  select delivered_at, cancelled_at into v_delivered, v_cancelled
    from orders where id = p_order_id for update;
  if not found then raise exception 'ORDER_NOT_FOUND'; end if;

  if p_cancelled is true and v_delivered is not null then
    raise exception 'ORDER_DELIVERED';
  end if;
  if p_delivered is true and v_cancelled is not null then
    raise exception 'ORDER_CANCELLED';
  end if;
  if p_delivered is false and exists (
    select 1 from order_items where order_id = p_order_id and fulfilled_qty > 0
  ) then
    raise exception 'ORDER_HANDED_OVER';
  end if;

  update orders set
    delivered_at = case when p_delivered is null then delivered_at
                        when p_delivered then coalesce(delivered_at, now()) else null end,
    cancelled_at = case when p_cancelled is null then cancelled_at
                        when p_cancelled then coalesce(cancelled_at, now()) else null end
    where id = p_order_id;
end $$;

-- Delete an order — the check-then-act the service used to do in two PostgREST
-- transactions, where a handover could commit between the sales count and the delete
-- (orphaning its sale into POS history as a walk-in via the on-delete-set-null FK).
-- One transaction: lock the row, re-check under the lock, delete (order_items cascade).
create or replace function delete_demand_order(p_order_id uuid) returns void
language plpgsql as $$
begin
  perform 1 from orders where id = p_order_id for update;
  if not found then raise exception 'ORDER_NOT_FOUND'; end if;
  if exists (select 1 from sales where order_id = p_order_id) then
    raise exception 'ORDER_HANDED_OVER';
  end if;
  delete from orders where id = p_order_id;
end $$;

create or replace function pull_subscriptions_into_demand(p_orders jsonb) returns integer
language plpgsql as $$
declare
  ord jsonb; v_order_id uuid; v_count integer := 0;
begin
  for ord in select value from jsonb_array_elements(p_orders) loop
    if ord->'items' is null or jsonb_array_length(ord->'items') = 0 then continue; end if;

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

-- ── Phase A · Slice 4 — POS sales + Ledger + fulfillment ─────────────────────
-- A sale draws the finished-goods pool down, posts revenue to the ledger, and —
-- when tied to a demand order — sets order_items.fulfilled_qty. Header
-- total/discount are independent of the line sum (packages/comps: a $0 line still
-- consumes stock). record_sale is idempotent on the CLIENT-generated sale id so
-- the Slice-5 offline outbox replays without double-posting. Pool decrement is
-- limited to directly-sold `produced` items this slice.
create table sales (
  id            uuid primary key,                    -- client-generated (no default): idempotency key
  occurred_at   timestamptz not null default now(),
  currency      text not null check (currency in ('usd','lbp')),
  usd_lbp_rate  numeric check (usd_lbp_rate > 0),
  subtotal_usd  numeric not null default 0 check (subtotal_usd >= 0),
  discount_usd  numeric not null default 0 check (discount_usd >= 0),
  total_usd     numeric not null check (total_usd >= 0),
  tip_usd       numeric not null default 0 check (tip_usd >= 0),   -- staff tip, not revenue
  order_id      uuid references orders on delete set null,
  note          text,
  superseded_at timestamptz,   -- null = live version; set when a reopen supersedes it
  tab_id        uuid,          -- back-link for a table's version history; FK added after `tabs` exists
  created_at    timestamptz not null default now()
);
create index sales_tab_idx on sales (tab_id) where tab_id is not null;

create table sale_lines (
  id             uuid primary key default gen_random_uuid(),
  sale_id        uuid not null references sales    on delete cascade,
  product_id     uuid references products on delete restrict,      -- null = custom off-menu line
  qty            numeric not null check (qty > 0),
  unit_price_usd numeric not null default 0 check (unit_price_usd >= 0),
  unit_cost_usd  numeric not null default 0 check (unit_cost_usd  >= 0),
  label          text,                                             -- name for a custom line (product_id null)
  created_at     timestamptz not null default now()
);
create index sale_lines_sale_idx    on sale_lines (sale_id);
create index sale_lines_product_idx on sale_lines (product_id);

create table ledger_entries (
  id              uuid primary key default gen_random_uuid(),
  occurred_at     timestamptz not null default now(),
  direction       text not null check (direction in ('in','out')),
  category        text not null,                                -- 'sale_revenue' now
  amount_usd      numeric not null check (amount_usd >= 0),
  currency        text check (currency in ('usd','lbp')),
  amount_original numeric,
  usd_lbp_rate    numeric,
  sale_id         uuid references sales on delete set null,
  note            text,
  created_at      timestamptz not null default now()
);
create index ledger_entries_occurred_idx on ledger_entries (occurred_at);

-- ── Table tabs (dine-in running orders) ───────────────────────────────────────
-- Labeled by table/guest, no customer, never a reservation. Items freely edited
-- while open; checkout posts one sale via record_sale and closes the tab.
create table tabs (
  id         uuid primary key default gen_random_uuid(),
  label      text not null,                                    -- table number or a guest's name
  status     text not null default 'open' check (status in ('open','closed','void')),
  note       text,
  sale_id    uuid references sales on delete set null,         -- set at checkout
  opened_at  timestamptz not null default now(),
  closed_at  timestamptz,
  created_at timestamptz default now()
);
create index tabs_open_idx on tabs (status, opened_at);

create table tab_items (
  id             uuid primary key default gen_random_uuid(),
  tab_id         uuid not null references tabs     on delete cascade,
  product_id     uuid references products on delete restrict,   -- null = custom off-menu line
  qty            numeric not null check (qty > 0),
  unit_price_usd numeric check (unit_price_usd >= 0),
  label          text,                                          -- name for a custom line (product_id null)
  -- Units of this line carried to the table. delivered_qty >= qty means served. No
  -- `<= qty` constraint on purpose: sync_tab replaces the whole item set from the client,
  -- and a hard bound would let one bad value make a tab permanently unsyncable. The
  -- clamp trigger below enforces it instead, where it can correct rather than reject.
  delivered_qty  numeric not null default 0 check (delivered_qty >= 0),
  created_at     timestamptz default now(),
  -- Named to match 20260731110000_custom_tab_items.sql — the mirror once left it
  -- anonymous, so a migration referencing the name would pass on prod and fail on a
  -- schema-rebuilt database.
  constraint tab_items_product_or_label check (product_id is not null or label is not null)
);

-- Floors delivered_qty into [0, qty] for EVERY writer, present and future. Added after
-- pay_tab_items was found decrementing qty without it, which left the unpaid remainder of
-- a split-paid line reading as served.
CREATE OR REPLACE FUNCTION public.clamp_tab_item_delivered()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
begin
  new.delivered_qty := least(greatest(coalesce(new.delivered_qty, 0), 0), new.qty);
  return new;
end $function$;

drop trigger if exists tab_items_clamp_delivered on tab_items;
create trigger tab_items_clamp_delivered
  before insert or update on tab_items
  for each row execute function clamp_tab_item_delivered();
create index tab_items_tab_idx on tab_items (tab_id);
-- one line per product for menu items; custom (null product) lines are unconstrained
create unique index tab_items_tab_product_uq on tab_items (tab_id, product_id) where product_id is not null;

-- sales.tab_id → tabs (defined here because `sales` is created before `tabs` — mutual FK)
alter table sales add constraint sales_tab_id_fkey foreign key (tab_id) references tabs on delete set null;

create or replace function record_sale(p_sale jsonb, p_lines jsonb) returns uuid
language plpgsql as $$
declare
  v_sale_id    uuid := (p_sale->>'id')::uuid;
  v_order_id   uuid := nullif(p_sale->>'order_id', '')::uuid;
  v_at         timestamptz := coalesce(nullif(p_sale->>'occurred_at', '')::timestamptz, now());
  v_currency   text := p_sale->>'currency';
  v_rate       numeric := nullif(p_sale->>'usd_lbp_rate', '')::numeric;
  v_tip        numeric := coalesce(nullif(p_sale->>'tip_usd', '')::numeric, 0);
  v_rows       integer;
  v_superseded boolean;
  rec          jsonb;
  v_product    uuid;
  v_qty        numeric;
  v_price      numeric;
  v_open       numeric;
  v_class      text;
  v_reason     text;
  v_posted     numeric := 0;   -- Σ posted qty × price (handover total; can be 0 for a comp)
  v_posted_qty numeric := 0;   -- Σ posted qty — the "did anything post?" question is a
                               -- QUANTITY question; keying the no-op revert on dollars
                               -- half-reverted a fully-comped ($0) handover (round 22 M1)
  v_amount     numeric;        -- revenue actually posted (handover: v_posted; walk-in: client total)
  v_original   numeric;        -- amount_original to store on the ledger entry
  v_order_cancelled timestamptz;
  v_order_delivered timestamptz;
  v_order_missing   boolean := false;
begin
  -- Handover: lock the ORDER row first, then its lines in a stable order — one
  -- consistent orders→order_items lock order shared with update_order_lifecycle, so a
  -- concurrent Cancel and a handover serialize instead of racing. The lifecycle
  -- verdicts read here are RAISED only after the idempotent-replay return below:
  -- "same id ⇒ same answer" — a lost-response retry of a committed handover must keep
  -- getting its replay answer even if the order was cancelled in between.
  if v_order_id is not null then
    select cancelled_at, delivered_at into v_order_cancelled, v_order_delivered
      from orders where id = v_order_id for update;
    if not found then v_order_missing := true; end if;
    perform 1 from order_items where order_id = v_order_id order by product_id for update;
  end if;

  insert into sales
    (id, occurred_at, currency, usd_lbp_rate, subtotal_usd, discount_usd, total_usd, tip_usd, order_id, note)
  values (
    v_sale_id, v_at, v_currency, v_rate,
    coalesce(nullif(p_sale->>'subtotal_usd', '')::numeric, 0),
    coalesce(nullif(p_sale->>'discount_usd', '')::numeric, 0),
    coalesce(nullif(p_sale->>'total_usd', '')::numeric, 0),
    v_tip,
    v_order_id,
    nullif(p_sale->>'note', '')
  )
  on conflict (id) do nothing;

  get diagnostics v_rows = row_count;
  if v_rows = 0 then
    -- The replay verdict lives HERE — the one function both tab money paths share. A
    -- LIVE prior sale is a true idempotent replay: return its id, post nothing. A
    -- REOPEN-SUPERSEDED one is not "recorded" any more — its revenue and tip were
    -- reversed — so silently returning its id let a stale drain-retried checkout close
    -- the tab against the gutted sale and book nothing. The stale retry loses: the
    -- reopen is newer human intent; the caller gets a 409 and a human re-decides.
    -- Plain select-into, not STRICT: the handover no-op branch below deletes its own
    -- sales header, so a concurrent duplicate can find NO row — that too is a live
    -- replay (v_superseded null → no raise).
    select (s.superseded_at is not null) into v_superseded from sales s where s.id = v_sale_id;
    if coalesce(v_superseded, false) then
      raise exception 'SALE_SUPERSEDED';
    end if;
    return v_sale_id;   -- idempotent replay: already recorded, do not re-post
  end if;

  -- Lifecycle verdicts, AFTER the replay return (see the lock comment above): a FRESH
  -- handover against a deleted or cancelled order refuses — the fresh insert above
  -- rolls back with the exception. The server owns this rule because the client's
  -- render guards cannot see another device's Cancel (round 22 m1).
  if v_order_id is not null then
    if v_order_missing then raise exception 'ORDER_NOT_FOUND'; end if;
    if v_order_cancelled is not null then raise exception 'ORDER_CANCELLED'; end if;
    -- The cancel guard's mirror (round 23 M3): a stale device must not post revenue
    -- and draw stock over another device's "Mark delivered (no stock)" decision. The
    -- FULL handover is unharmed — its own delivered stamp happens after the lines
    -- post, and its lost-response retry returns at the replay verdict above. One
    -- accepted edge: a retry of a handover whose FIRST run took the all-clamped
    -- self-delete on a since-delivered order gets this 409 instead of a repeated
    -- silent no-op — money-safe both runs (nothing posted either time).
    if v_order_delivered is not null then raise exception 'ORDER_DELIVERED'; end if;
  end if;

  for rec in select value from jsonb_array_elements(p_lines) loop
    v_product := nullif(rec->>'product_id', '')::uuid;   -- null = custom off-menu line
    v_qty     := coalesce(nullif(rec->>'qty', '')::numeric, 0);
    if v_qty <= 0 then continue; end if;
    v_price   := coalesce(nullif(rec->>'unit_price_usd', '')::numeric, 0);

    -- Handover: clamp the posted qty to the row's open remainder (rows already
    -- locked above), so a stale/racing client can't post more than is open.
    if v_order_id is not null then
      select greatest(qty - fulfilled_qty - missing_qty, 0) into v_open
        from order_items where order_id = v_order_id and product_id = v_product;
      v_qty := least(v_qty, coalesce(v_open, 0));
      if v_qty <= 0 then continue; end if;
    end if;

    insert into sale_lines (sale_id, product_id, qty, unit_price_usd, unit_cost_usd, label)
    values (
      v_sale_id, v_product, v_qty, v_price,
      coalesce(nullif(rec->>'unit_cost_usd', '')::numeric, 0),
      nullif(rec->>'label', '')
    );

    -- Inventory only draws down for real produced products; a custom line has none.
    if v_product is not null then
      select cost_class into v_class from products where id = v_product;
      if v_class = 'produced' then
        v_reason := case when v_order_id is not null then 'handover' else 'sale' end;
        insert into product_movements (product_id, qty, reason, order_id, occurred_at)
        values (v_product, -v_qty, v_reason, v_order_id, v_at);
      end if;
    end if;

    if v_order_id is not null then
      update order_items set fulfilled_qty = fulfilled_qty + v_qty
        where order_id = v_order_id and product_id = v_product;
      v_posted     := v_posted + v_qty * v_price;
      v_posted_qty := v_posted_qty + v_qty;
    end if;
  end loop;

  -- Handover that posted nothing — keyed on QUANTITY: every targeted line was already
  -- fulfilled/missing (a racing client), so every line clamp-skipped before writing
  -- anything. Only then is "no sale_lines/movements were written" true and the header
  -- delete a full revert. A fully-COMPED handover (real qty at $0) has v_posted = 0
  -- but v_posted_qty > 0 and deliberately POSTS — a comp is a real event: $0 sale with
  -- true COGS, stock drawn, order delivered ("the system should accept a $0 sale" —
  -- user decision 2026-09-04).
  if v_order_id is not null and v_posted_qty <= 0 then
    delete from sales where id = v_sale_id;
    return v_sale_id;
  end if;

  -- Handover money is server-authoritative: overwrite the client figures with what
  -- actually posted (no discount/package total path on a handover).
  if v_order_id is not null then
    update sales
      set subtotal_usd = v_posted, discount_usd = 0, total_usd = v_posted
      where id = v_sale_id;
  end if;

  -- Mark delivered only when the order HAS lines and every line is fully handed over.
  if v_order_id is not null
     and exists (select 1 from order_items where order_id = v_order_id)
     and not exists (select 1 from order_items where order_id = v_order_id and fulfilled_qty < qty) then
    update orders set delivered_at = coalesce(delivered_at, v_at) where id = v_order_id;
  end if;

  -- Revenue = what actually posted. amount_original tracks the posted total in the
  -- original currency (null unless LBP). Skip a zero entry so a no-op leaves no noise.
  v_amount := case when v_order_id is not null
                   then v_posted
                   else coalesce(nullif(p_sale->>'total_usd', '')::numeric, 0) end;
  v_original := case
    when v_order_id is not null then
      case when v_currency = 'lbp' and v_rate is not null then v_posted * v_rate else null end
    else nullif(p_sale->>'amount_original', '')::numeric
  end;

  if v_amount > 0 then
    insert into ledger_entries
      (occurred_at, direction, category, amount_usd, currency, amount_original, usd_lbp_rate, sale_id, note)
    values (
      v_at, 'in', 'sale_revenue', v_amount, v_currency, v_original, v_rate, v_sale_id,
      nullif(p_sale->>'note', '')
    );
  end if;

  -- Tip: money to staff, not revenue — its own `tip` ledger category (counts toward the
  -- cash drawer, never toward revenue/margin). The no-op handover already returned above.
  if v_tip > 0 then
    insert into ledger_entries
      (occurred_at, direction, category, amount_usd, currency, amount_original, usd_lbp_rate, sale_id, note)
    values (
      v_at, 'in', 'tip', v_tip, v_currency,
      case when v_currency = 'lbp' and v_rate is not null then v_tip * v_rate else null end,
      v_rate, v_sale_id, nullif(p_sale->>'note', '')
    );
  end if;

  return v_sale_id;
end $$;

-- Checkout a tab: post ONE sale for its items and close it, atomically. Reuses the
-- hardened record_sale (order_id null = plain walk-in path). Idempotent — a retry on
-- an already-closed tab returns its recorded sale without re-posting.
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

  -- Revalidate INSIDE the lock: p_lines were priced from a read taken before it, and a
  -- concurrent split payment can shrink the tab in between — recording the stale set
  -- booked the paid lines twice. Exact (tab_item_id, qty) set match or TAB_CHANGED.
  if (select count(*) from tab_items where tab_id = p_tab_id) <> jsonb_array_length(p_lines)
     or exists (
       select 1
       from jsonb_array_elements(p_lines) l
       left join tab_items ti
         on ti.id = (l->>'tab_item_id')::uuid and ti.tab_id = p_tab_id
       where ti.id is null or ti.qty <> (l->>'qty')::numeric
     )
  then
    raise exception 'TAB_CHANGED';
  end if;

  v_sale_id := record_sale(p_sale, p_lines);
  update sales set tab_id = p_tab_id where id = v_sale_id;
  -- Close day follows the sale's date (Tables history groups by closed_at) so a
  -- backdated tab lands on the same day here and in /stats (sales.occurred_at).
  update tabs
     set status    = 'closed',
         closed_at = coalesce(nullif(p_sale->>'occurred_at', '')::timestamptz, now()),
         sale_id   = v_sale_id
   where id = p_tab_id;
  return v_sale_id;
end $$;

-- Split a bill: pay a SUBSET of a tab's items now. Posts one sale for the selected lines
-- (tagged with tab_id → shows under the table in the unified history), removes the paid
-- quantities from the tab, and closes the tab once nothing is left. Each split is a normal
-- sale. p_lines carries per line: tab_item_id + qty plus the sale-line fields record_sale
-- reads (product_id, label, unit_price_usd, unit_cost_usd). Idempotent on p_sale.id.
CREATE OR REPLACE FUNCTION public.pay_tab_items(p_tab_id uuid, p_sale jsonb, p_lines jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
AS $function$
declare
  v_status    text;
  v_sale_id   uuid := (p_sale->>'id')::uuid;
  v_line      jsonb;
  v_have      numeric;
  v_remaining integer;
begin
  select status into v_status from tabs where id = p_tab_id for update;
  if v_status is null then raise exception 'Tab % not found', p_tab_id; end if;

  -- Retry guard FIRST (before the open-check): a retried request whose sale already posted —
  -- including the split that closed the tab — returns the same id instead of raising, so a
  -- lost-response re-tap is a true no-op (mirrors checkout_tab). Needs the client to send a
  -- stable p_sale.id. Superseded sales are NOT "recorded" (their money was reversed by a
  -- reopen) — without the filter this guard returned one as success with nothing posted;
  -- filtered, the replay falls through to record_sale's own verdict, which raises.
  if v_sale_id is not null and exists (select 1 from sales where id = v_sale_id and tab_id = p_tab_id
                                        and superseded_at is null) then
    return v_sale_id;
  end if;

  if v_status <> 'open' then raise exception 'This tab is not open.'; end if;

  -- Validate + lock each line against the tab's CURRENT qty (not the caller's stale read): the
  -- tab lock serializes concurrent pays, and this re-read rejects paying more than is left, so
  -- two devices can't over-draw the same tab. Runs before record_sale so a rejection rolls the
  -- whole transaction back with no sale posted.
  for v_line in select value from jsonb_array_elements(p_lines) loop
    select qty into v_have from tab_items
     where id = (v_line->>'tab_item_id')::uuid and tab_id = p_tab_id
     for update;
    if v_have is null then
      raise exception 'An item is no longer on this tab — reload and try again.';
    end if;
    if (v_line->>'qty')::numeric > v_have then
      raise exception 'Paying more than is on the tab.';
    end if;
  end loop;

  v_sale_id := record_sale(p_sale, p_lines);   -- server COGS, stock draw, revenue+tip ledger
  update sales set tab_id = p_tab_id where id = v_sale_id;

  -- Remove the paid quantities (keyed by tab_item id so custom + duplicate lines are
  -- unambiguous); drop any line that reaches zero. Delete FIRST so the update only touches
  -- surviving lines.
  for v_line in select value from jsonb_array_elements(p_lines) loop
    delete from tab_items
     where id = (v_line->>'tab_item_id')::uuid and tab_id = p_tab_id
       and qty <= (v_line->>'qty')::numeric;
    update tab_items
       set qty           = qty - (v_line->>'qty')::numeric,
           -- Paid units take their served status with them, mirroring drawQty on the
           -- client: pay for 2 of 3 with 2 carried out and the remaining one is NOT
           -- served. greatest() floors it; the clamp trigger caps it.
           delivered_qty = greatest(delivered_qty - (v_line->>'qty')::numeric, 0)
     where id = (v_line->>'tab_item_id')::uuid and tab_id = p_tab_id;
  end loop;

  -- Nothing left to pay → close the tab (its last split sale becomes tabs.sale_id).
  select count(*) into v_remaining from tab_items where tab_id = p_tab_id;
  if v_remaining = 0 then
    update tabs
       set status    = 'closed',
           closed_at = coalesce(nullif(p_sale->>'occurred_at', '')::timestamptz, now()),
           sale_id   = v_sale_id
     where id = p_tab_id;
  end if;

  return v_sale_id;
end $function$;

-- Reopen a checked-out tab for correction: supersede its live sale (reverse revenue/tip +
-- back out produced inventory) and return the tab to editable. Idempotent — only a closed
-- tab with a live sale is acted on. Re-checkout then posts a fresh sale version.
CREATE OR REPLACE FUNCTION public.reopen_tab(p_tab_id uuid)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
declare
  v_status  text;
  v_sale_id uuid;
begin
  select status, sale_id into v_status, v_sale_id from tabs where id = p_tab_id for update;
  if v_status is null then
    raise exception 'Tab % not found', p_tab_id;
  end if;
  if v_status <> 'closed' or v_sale_id is null then
    return;
  end if;

  -- Reverse revenue + tip (ledger rows carry sale_id — same handle amend_sale_tip uses).
  delete from ledger_entries where sale_id = v_sale_id and category in ('sale_revenue', 'tip');

  -- Reverse the inventory draw: a compensating +qty movement per PRODUCED line (movements
  -- have no sale_id, so reconstruct from sale_lines; on-hand is a pure Σ qty, so +qty nets it).
  insert into product_movements (product_id, qty, reason, occurred_at, note)
  select sl.product_id, sl.qty, 'adjustment', now(), 'reopen reversal of sale ' || v_sale_id
  from sale_lines sl
  join products p on p.id = sl.product_id
  where sl.sale_id = v_sale_id and p.cost_class = 'produced';

  -- Keep the sale row + lines for the audit/version trail; mark it superseded.
  update sales set superseded_at = now() where id = v_sale_id;

  -- Tab is editable again; it has no live sale until re-checkout.
  update tabs set status = 'open', sale_id = null, closed_at = null where id = p_tab_id;

  -- A split ("pay some now") DELETES each item as it's paid, so a fully-split tab reopens empty
  -- and reversing the revenue would strand the goods. Rebuild the tab from the sale we just
  -- superseded so items ⇄ revenue stay symmetric. No-op for a normal checkout (its items were
  -- never removed → the tab isn't empty → nothing is duplicated).
  if not exists (select 1 from tab_items where tab_id = p_tab_id) then
    insert into tab_items (tab_id, product_id, qty, unit_price_usd, label, delivered_qty)
    -- Restored units come back marked served. They were paid for, which is the same
    -- assumption pay_tab_items makes on the way out when it subtracts the paid qty from
    -- delivered_qty. The true per-unit state isn't recoverable either way; defaulting to 0
    -- would put a false "N waiting" badge on every reopened split-paid tab, for food the
    -- customer has already eaten — noise that erodes trust in the badge itself.
    select p_tab_id, sl.product_id, sl.qty, sl.unit_price_usd, sl.label, sl.qty
    from sale_lines sl
    where sl.sale_id = v_sale_id;
  end if;
end $function$;

-- Mirror an offline-edited tab's state (no sale, no COGS — the route posts the sale
-- via checkoutTab). Upserts the tab as OPEN by client id + whole-tab-replaces items,
-- so it converges regardless of offline op count; short-circuits a server-closed tab.
CREATE OR REPLACE FUNCTION public.sync_tab(p_tab jsonb, p_items jsonb)
 RETURNS text
 LANGUAGE plpgsql
AS $function$
declare
  v_id     uuid := (p_tab->>'id')::uuid;
  v_status text;
begin
  select status into v_status from tabs where id = v_id for update;
  if v_status = 'closed' then
    return 'closed';
  end if;

  insert into tabs (id, label, status, note, opened_at)
  values (
    v_id, p_tab->>'label', coalesce(p_tab->>'status', 'open'),
    nullif(p_tab->>'note', ''),
    coalesce(nullif(p_tab->>'opened_at', '')::timestamptz, now())
  )
  on conflict (id) do update
    set label     = excluded.label,
        note      = excluded.note,
        status    = case when tabs.status = 'open' then excluded.status else tabs.status end,
        closed_at = case when excluded.status = 'void' then now() else tabs.closed_at end;

  delete from tab_items where tab_id = v_id;
  insert into tab_items (id, tab_id, product_id, qty, unit_price_usd, label, delivered_qty)
  select (e->>'id')::uuid, v_id, nullif(e->>'product_id', '')::uuid,
         (e->>'qty')::numeric, nullif(e->>'unit_price_usd', '')::numeric,
         nullif(e->>'label', ''),
         -- Clamp rather than trust: never more delivered than ordered, never negative.
         least(
           greatest(coalesce(nullif(e->>'delivered_qty', '')::numeric, 0), 0),
           (e->>'qty')::numeric
         )
  from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) e;

  return (select status from tabs where id = v_id);
end $function$;

-- Amend the tip on an already-recorded sale (e.g. a tip forgotten at checkout).
-- Tips are decoupled from revenue — their own `tip` ledger category — so this only
-- rewrites the sale's tip_usd and its single `tip` ledger entry. The sale_revenue
-- entry, sale_lines, and inventory movements are never touched. Idempotent: setting
-- the tip to a value converges regardless of how many times it runs.
create or replace function amend_sale_tip(p_sale_id uuid, p_tip_usd numeric) returns void
language plpgsql as $$
declare
  v_currency text;
  v_rate     numeric;
  v_at       timestamptz;
  v_note     text;
begin
  if p_tip_usd is null or p_tip_usd < 0 then
    raise exception 'Tip must be >= 0';
  end if;

  select currency, usd_lbp_rate, occurred_at, note
    into v_currency, v_rate, v_at, v_note
    from sales where id = p_sale_id for update;
  if not found then
    raise exception 'Sale % not found', p_sale_id;
  end if;

  update sales set tip_usd = p_tip_usd where id = p_sale_id;

  -- Rebuild the single tip ledger entry from scratch (revenue untouched).
  delete from ledger_entries where sale_id = p_sale_id and category = 'tip';
  if p_tip_usd > 0 then
    insert into ledger_entries
      (occurred_at, direction, category, amount_usd, currency, amount_original, usd_lbp_rate, sale_id, note)
    values (
      v_at, 'in', 'tip', p_tip_usd, v_currency,
      case when v_currency = 'lbp' and v_rate is not null then p_tip_usd * v_rate else null end,
      v_rate, p_sale_id, v_note
    );
  end if;
end $$;

-- Re-date a recorded sale (backdate a forgotten sale, or fix a wrong date). Moves the
-- sale, its ledger entries (revenue + tip, so they count on the new day), and — for a
-- tab sale — the tab's close day, keeping Tables history (which groups by closed_at)
-- aligned with /stats. NOTE: product_movements carry no sale_id and can't be re-dated
-- here; on-hand is a pure Σ qty (date-agnostic), so this is harmless. A backdated NEW
-- sale dates its movements correctly via record_sale; only amend leaves them as-is.
--
-- Closed days: ONE posture, warn-don't-block (aligned 20260903). The hard block this
-- function once carried was the lone exception among the closed-day money mutations —
-- reopen_tab and amend_sale_tip pass through stale-flagged by design — and its message
-- named a remedy that never existed. The ledger UPDATE below fires
-- mark_day_close_stale, whose UPDATE arms were built for exactly this case: they mark
-- BOTH the origin and destination days' closes stale; amend_day_close is the repair.
-- Known money-nil residual: a $0 sale (full comp, no tip) has no ledger rows, so its
-- date-move fires no trigger — /stats counts shift on a closed day unmarked, but
-- day_expected is ledger-derived, so no drawer figure moves.
create or replace function amend_sale_date(p_sale_id uuid, p_occurred_at timestamptz) returns void
language plpgsql as $$
begin
  if p_occurred_at is null then
    raise exception 'A date is required';
  end if;

  perform 1 from sales where id = p_sale_id for update;
  if not found then
    raise exception 'Sale % not found', p_sale_id;
  end if;

  update sales          set occurred_at = p_occurred_at where id      = p_sale_id;
  update ledger_entries set occurred_at = p_occurred_at where sale_id = p_sale_id;
  update tabs           set closed_at   = p_occurred_at where sale_id = p_sale_id;
end $$;

-- Sales rollup aggregate (revenue / COGS / counts) for a [from, to) window, so
-- stats doesn't fetch every sale row + inline every id into an .in() filter.
create or replace function sales_revenue_cogs(
  p_from timestamptz default null,
  p_to   timestamptz default null
) returns table (revenue numeric, cogs numeric, sale_count bigint, item_count numeric)
language sql stable as $$
  with win as (
    select id, total_usd
    from sales
    where superseded_at is null
      and (p_from is null or occurred_at >= p_from)
      and (p_to   is null or occurred_at <  p_to)
  )
  select
    coalesce((select sum(total_usd) from win), 0)::numeric                    as revenue,
    coalesce((select sum(sl.qty * sl.unit_cost_usd)
              from sale_lines sl join win on win.id = sl.sale_id), 0)::numeric as cogs,
    (select count(*) from win)                                                as sale_count,
    coalesce((select sum(sl.qty)
              from sale_lines sl join win on win.id = sl.sale_id), 0)::numeric as item_count
$$;

-- Top products by POS revenue in a [from, to) window (aggregate; no row fetch).
-- Each line is weighted by the sale's total/subtotal ratio so order-level discounts +
-- package totals are allocated across lines and the column reconciles with the
-- Σ sales.total_usd KPI. subtotal_usd = 0 (all-free lines) falls back to gross (/0 guard).
create or replace function top_products_by_revenue(
  p_from  timestamptz default null,
  p_to    timestamptz default null,
  p_limit integer     default 10
) returns table (product_id uuid, name text, qty numeric, revenue numeric)
language sql stable as $$
  select sl.product_id, coalesce(p.name, 'Custom item') as name,
         sum(sl.qty)::numeric as qty,
         sum(
           sl.qty * sl.unit_price_usd
           * case when s.subtotal_usd > 0 then s.total_usd / s.subtotal_usd else 1 end
         )::numeric as revenue
  from sale_lines sl
  join sales s     on s.id = sl.sale_id
  left join products p on p.id = sl.product_id
  where s.superseded_at is null
    and (p_from is null or s.occurred_at >= p_from)
    and (p_to   is null or s.occurred_at <  p_to)
  group by sl.product_id, coalesce(p.name, 'Custom item')
  order by revenue desc
  limit greatest(p_limit, 0)
$$;

-- Read-only: list completed QUICK (walk-in counter) sales for the sales-history view.
-- A quick sale is a sale with no order (order_id null) that no tab points at — order_id
-- null alone also matches table-checkout sales, so we anti-join against tabs.sale_id.
-- Returns each sale + its lines as jsonb, newest first, windowed + capped. Touches no
-- data and none of the money-writing RPCs.
create or replace function list_quick_sales(
  p_since timestamptz default null,
  p_limit integer     default 1000
) returns table (
  id           uuid,
  occurred_at  timestamptz,
  currency     text,
  total_usd    numeric,
  discount_usd numeric,
  tip_usd      numeric,
  note         text,
  lines        jsonb
) language sql stable as $$
  select s.id, s.occurred_at, s.currency, s.total_usd, s.discount_usd, s.tip_usd, s.note,
         coalesce((
           select jsonb_agg(
                    jsonb_build_object(
                      'qty',            sl.qty,
                      'name',           coalesce(p.name, sl.label, 'Custom item'),
                      'unit_price_usd', sl.unit_price_usd
                    ) order by sl.created_at
                  )
           from sale_lines sl
           left join products p on p.id = sl.product_id
           where sl.sale_id = s.id
         ), '[]'::jsonb) as lines
  from sales s
  where s.superseded_at is null
    and s.order_id is null
    and not exists (select 1 from tabs t where t.sale_id = s.id)
    and (p_since is null or s.occurred_at >= p_since)
  order by s.occurred_at desc
  limit greatest(p_limit, 0)
$$;

-- Unified POS sales history: walk-in quick sales AND table checkouts (incl. split
-- payments). list_quick_sales generalized — drops the tab anti-join and left-joins
-- tabs for a nullable tab_label (null = walk-in). One row per sale/payment.
create or replace function list_pos_sales(
  p_since timestamptz default null,
  p_limit integer     default 2000
) returns table (
  id           uuid,
  occurred_at  timestamptz,
  tab_id       uuid,
  tab_label    text,
  currency     text,
  total_usd    numeric,
  discount_usd numeric,
  tip_usd      numeric,
  note         text,
  lines        jsonb
) language sql stable as $$
  select s.id, s.occurred_at, s.tab_id, t.label as tab_label, s.currency,
         s.total_usd, s.discount_usd, s.tip_usd, s.note,
         coalesce((
           select jsonb_agg(
                    jsonb_build_object(
                      'qty',            sl.qty,
                      'name',           coalesce(p.name, sl.label, 'Custom item'),
                      'unit_price_usd', sl.unit_price_usd
                    ) order by sl.created_at
                  )
           from sale_lines sl
           left join products p on p.id = sl.product_id
           where sl.sale_id = s.id
         ), '[]'::jsonb) as lines
  from sales s
  left join tabs t on t.id = s.tab_id
  where s.order_id is null
    and s.superseded_at is null
    and (p_since is null or s.occurred_at >= p_since)
  order by s.occurred_at desc
  limit greatest(p_limit, 0)
$$;

-- ── Reservation aggregates ────────────────────────────────────────────────────
-- Σ open demand / in-production per product, and the open order lines themselves —
-- filtered server-side to the live set so they don't fetch every lifetime
-- order_items/bake_items row (which PostgREST would truncate at max-rows).

create or replace function open_demand_by_product()
returns table (product_id uuid, open_qty numeric)
language sql stable as $$
  select oi.product_id,
         sum(greatest(oi.qty - oi.fulfilled_qty - oi.missing_qty, 0))::numeric as open_qty
  from order_items oi
  join orders o on o.id = oi.order_id
  where o.delivered_at is null and o.cancelled_at is null
  group by oi.product_id
  having sum(greatest(oi.qty - oi.fulfilled_qty - oi.missing_qty, 0)) > 0
$$;

create or replace function in_production_by_product()
returns table (product_id uuid, outstanding numeric)
language sql stable as $$
  select bi.product_id,
         sum(greatest(bi.planned_qty - bi.produced_qty, 0))::numeric as outstanding
  from bake_items bi
  join bakes b on b.id = bi.bake_id
  where b.status not in ('done', 'cancelled')
  group by bi.product_id
  having sum(greatest(bi.planned_qty - bi.produced_qty, 0)) > 0
$$;

-- Open order lines behind each PRODUCED product's demand (soonest-due first), for
-- the plan-a-bake "what's needed" panel. Server-filtered to open lines of open
-- orders, so the result set is bounded by live demand, not lifetime order_items.
create or replace function open_order_lines_by_product()
returns table (
  product_id    uuid,
  product_name  text,
  order_id      uuid,
  order_number  integer,
  customer_name text,
  needed_by     date,
  open          numeric
)
language sql stable as $$
  select oi.product_id,
         p.name as product_name,
         o.id   as order_id,
         o.order_number,
         coalesce(c.name, 'Unknown') as customer_name,
         o.needed_by,
         (oi.qty - oi.fulfilled_qty - oi.missing_qty)::numeric as open
  from order_items oi
  join orders   o on o.id = oi.order_id
  join products p on p.id = oi.product_id
  left join customers c on c.id = o.customer_id
  where o.delivered_at is null
    and o.cancelled_at is null
    and p.cost_class = 'produced'
    and (oi.qty - oi.fulfilled_qty - oi.missing_qty) > 0
  order by oi.product_id, o.needed_by asc nulls last, o.order_number
$$;

-- ── Row Level Security ────────────────────────────────────────────────────────
-- Simple policy for a 2-person team: any authenticated user can do anything.

alter table customers               enable row level security;
alter table ingredients             enable row level security;
alter table flour_compositions      enable row level security;
alter table flour_composition_parts enable row level security;
alter table recipes                 enable row level security;
alter table recipe_parts            enable row level security;
alter table stores                  enable row level security;
alter table menu_sections           enable row level security;
alter table receipts                enable row level security;
alter table receipt_items           enable row level security;
alter table additional_costs        enable row level security;
alter table orders                  enable row level security;
alter table bakes                   enable row level security;
alter table customer_subscriptions  enable row level security;
alter table products                enable row level security;
alter table product_bom             enable row level security;
alter table product_movements       enable row level security;
alter table production_runs         enable row level security;
alter table bake_items              enable row level security;
alter table order_items             enable row level security;
alter table sales                   enable row level security;
alter table sale_lines              enable row level security;
alter table ledger_entries          enable row level security;
alter table tabs                    enable row level security;
alter table tab_items               enable row level security;

-- ── Roles + day close ────────────────────────────────────────────────────────
-- Mirrored from production (pg_dump/pg_get_functiondef, not hand-written). These arrived
-- with 20260807120000 and 20260813120000 and were never added here, so a database rebuilt
-- from this file had no roles table and no day close at all — while every page guard and
-- every API role check reads `profiles`. That silence is the same drift that dropped a
-- retry guard from pay_tab_items; see docs/tab-delivery-2026-08-25.md.
do $$ begin
  create type user_role as enum ('owner', 'cashier');
exception when duplicate_object then null;
end $$;

CREATE TABLE public.day_closes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_date date NOT NULL,
    counted_usd numeric NOT NULL,
    counted_lbp numeric NOT NULL,
    expected_usd numeric NOT NULL,
    expected_lbp numeric NOT NULL,
    variance_usd numeric NOT NULL,
    variance_lbp numeric NOT NULL,
    usd_lbp_rate numeric,
    note text,
    closed_at timestamp with time zone DEFAULT now() NOT NULL,
    closed_by uuid,
    reviewed_at timestamp with time zone,
    reviewed_by uuid,
    stale_at timestamp with time zone,
    CONSTRAINT day_closes_counted_lbp_check CHECK ((counted_lbp >= (0)::numeric)),
    CONSTRAINT day_closes_counted_usd_check CHECK ((counted_usd >= (0)::numeric)),
    CONSTRAINT day_closes_usd_lbp_rate_check CHECK ((usd_lbp_rate > (0)::numeric)),
    CONSTRAINT variance_needs_note CHECK ((((variance_usd = (0)::numeric) AND (variance_lbp = (0)::numeric)) OR (NULLIF(btrim(note), ''::text) IS NOT NULL)))
);
CREATE TABLE public.profiles (
    id uuid NOT NULL,
    role public.user_role DEFAULT 'cashier'::public.user_role NOT NULL,
    display_name text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.day_closes
    ADD CONSTRAINT day_closes_business_date_key UNIQUE (business_date);
ALTER TABLE ONLY public.day_closes
    ADD CONSTRAINT day_closes_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_pkey PRIMARY KEY (id);
CREATE INDEX day_closes_date_idx ON public.day_closes USING btree (business_date DESC);
ALTER TABLE ONLY public.day_closes
    ADD CONSTRAINT day_closes_closed_by_fkey FOREIGN KEY (closed_by) REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE ONLY public.day_closes
    ADD CONSTRAINT day_closes_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.day_closes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.is_owner()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (select 1 from profiles where id = auth.uid() and role = 'owner');
$function$;

CREATE OR REPLACE FUNCTION public.handle_new_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  insert into public.profiles (id) values (new.id) on conflict (id) do nothing;
  return new;
end $function$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function handle_new_user();

-- The day-close RPCs themselves. Mirroring only the `day_closes` TABLE would leave the
-- feature just as broken on a rebuild: lib/domain/ledger/service.ts calls day_expected,
-- close_day and amend_day_close by name, and a close silently never goes stale without
-- the ledger trigger. Latest live definitions (20260807120000 → 20260814140000).

-- Expected takings for a business date. `occurred_at` is timestamptz; a bare ::date would
-- bucket by UTC and misfile late-evening trade, so the business date is cast in Beirut
-- local time — the same rule close_day, amend_day_close and mark_day_close_stale use.
CREATE OR REPLACE FUNCTION public.day_expected(p_business_date date)
 RETURNS TABLE(expected_usd numeric, expected_lbp numeric)
 LANGUAGE sql
 STABLE
AS $function$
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
$function$;

-- Close a day: guard + insert + ledger post in one statement, matching record_sale /
-- checkout_tab. `p_closed_by` is passed explicitly because the app calls this through a
-- service-role client, for which auth.uid() is null.
CREATE OR REPLACE FUNCTION public.close_day(p_business_date date, p_counted_usd numeric, p_counted_lbp numeric, p_rate numeric DEFAULT NULL::numeric, p_note text DEFAULT NULL::text, p_closed_by uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
AS $function$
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
  -- guarantees a phantom variance. Scoped to tabs that could have contributed to THIS
  -- day's drawer — an unscoped count let one forgotten tab block every close forever.
  select count(*) into v_open_tabs
  from tabs
  where status = 'open'
    and (opened_at at time zone 'Asia/Beirut')::date <= p_business_date;
  if v_open_tabs > 0 then
    raise exception 'Resolve % open tab(s) from this day or earlier before closing', v_open_tabs;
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
    p_rate, nullif(btrim(p_note), ''),
    -- Explicit id wins; auth.uid() is the fallback for a user-cookie caller.
    coalesce(p_closed_by, auth.uid())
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
end $function$;

-- Let an owner re-count a day that was already closed. Amending re-reads expected from
-- the ledger (that is what makes it useful on a STALE close), clears the prior review,
-- and REPLACES the posted variance rather than adding a second one.
CREATE OR REPLACE FUNCTION public.amend_day_close(p_id uuid, p_counted_usd numeric, p_counted_lbp numeric, p_rate numeric DEFAULT NULL::numeric, p_note text DEFAULT NULL::text, p_amended_by uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
AS $function$
declare
  v_date         date;
  v_expected_usd numeric;
  v_expected_lbp numeric;
  v_var_usd      numeric;
  v_var_lbp      numeric;
  v_var_total    numeric;
begin
  select business_date into v_date from day_closes where id = p_id for update;
  if v_date is null then
    raise exception 'Day close % not found', p_id;
  end if;
  if p_counted_usd is null or p_counted_usd < 0 or p_counted_lbp is null or p_counted_lbp < 0 then
    raise exception 'Counted cash must be zero or more in both currencies';
  end if;

  select e.expected_usd, e.expected_lbp into v_expected_usd, v_expected_lbp
  from day_expected(v_date) e;

  v_var_usd := p_counted_usd - v_expected_usd;
  v_var_lbp := p_counted_lbp - v_expected_lbp;

  if (v_var_lbp <> 0 or p_counted_lbp > 0 or v_expected_lbp > 0)
     and (p_rate is null or p_rate <= 0) then
    raise exception 'A USD/LBP rate is required to amend a day with LBP cash';
  end if;

  v_var_total := v_var_usd + case when p_rate > 0 then v_var_lbp / p_rate else 0 end;

  update day_closes set
    counted_usd  = p_counted_usd,
    counted_lbp  = p_counted_lbp,
    expected_usd = v_expected_usd,
    expected_lbp = v_expected_lbp,
    variance_usd = v_var_usd,
    variance_lbp = v_var_lbp,
    usd_lbp_rate = p_rate,
    note         = nullif(btrim(p_note), ''),
    closed_at    = now(),
    closed_by    = coalesce(p_amended_by, closed_by),
    reviewed_at  = null,          -- a re-count invalidates the previous sign-off
    reviewed_by  = null,
    stale_at     = null           -- expected was just re-read, so it matches again
  where id = p_id;

  -- Replace the posted variance rather than adding a second one, or the ledger's cash
  -- position would drift by the superseded amount. Safe to delete/insert: the staleness
  -- trigger ignores cash_variance, so this cannot mark the close stale again.
  delete from ledger_entries
  where category = 'cash_variance'
    and (occurred_at at time zone 'Asia/Beirut')::date = v_date;

  if v_var_total <> 0 then
    insert into ledger_entries
      (occurred_at, direction, category, amount_usd, note)
    values (
      (v_date + time '23:59')::timestamp at time zone 'Asia/Beirut',
      case when v_var_total > 0 then 'in' else 'out' end,
      'cash_variance',
      abs(v_var_total),
      coalesce(nullif(btrim(p_note), ''), 'Day close variance (amended)')
    );
  end if;

  return p_id;
end $function$;

-- Staleness. A trigger on ledger_entries rather than edits inside reopen_tab /
-- amend_sale_tip: it catches every past and future writer without rewriting those
-- functions, and cannot be forgotten by a new one. `cash_variance` is excluded or
-- close_day would instantly mark its own close stale.
CREATE OR REPLACE FUNCTION public.mark_day_close_stale()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
end $function$;

drop trigger if exists ledger_marks_close_stale on ledger_entries;
create trigger ledger_marks_close_stale
  after insert or update or delete on ledger_entries
  for each row execute function mark_day_close_stale();

-- Access model: DENY BY DEFAULT.
--
-- RLS is enabled on every table above and there are deliberately NO policies, so the
-- `authenticated` role — which is every logged-in user, not an application role — can read
-- and write nothing directly. The app reaches data only through a service-role client
-- (lib/supabase-admin.ts), and permissions are enforced in TypeScript at one choke point:
-- `authedRoute`'s `role` option for API routes, `requireRole`/`requireOwner` for pages.
-- See docs/rbac-2026-08-10.md.
--
-- This file previously carried the old blanket `authenticated_full_access` policy and a
-- comment describing the money RPCs as browser-reachable. Both were made false in
-- production by 20260814120000/20260814120100 and were never mirrored here, so a database
-- rebuilt from this file came up with the entire pre-RBAC world restored: every table
-- writable from a browser session, and record_sale / pay_tab_items / checkout_tab callable
-- with nothing but the publishable key.

-- Function EXECUTE must be revoked from PUBLIC, not merely from `authenticated`. Postgres
-- grants EXECUTE to PUBLIC at creation and `authenticated` inherits it, so revoking the
-- role alone changes nothing — SECURITY DEFINER functions would still run for any session.
-- Revoking PUBLIC also strips service_role, which holds no explicit grant of its own, so it
-- is granted back in the same pass.
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to service_role', f.sig);
  end loop;
end $$;

-- New functions must not arrive executable by default.
alter default privileges in schema public revoke execute on functions from public;

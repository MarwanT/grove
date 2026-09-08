-- ── Phase A · Slice 1 — Unified product / menu catalog ───────────────────────
--
-- The first real domain entity: one SKU table across all three cost classes so
-- orders, the finished-goods pool, and the POS all reference products uniformly
-- (an order can mix a produced loaf and a resale frozen pizza on one ticket).
--
--   produced  — baked in-house from a recipe (+ a default flour composition);
--               cost = ingredient grams × $/g (the existing snapshot pipeline).
--   assembled — made in-house from a bill-of-materials (ingredients AND/OR other
--               products, e.g. a sandwich = bread sub-product + fillings).
--   resale    — bought finished and resold (drinks, frozen pizza); cost = buy price.
--
-- `retail_price` is the AUTHORITATIVE menu/POS price. The legacy
-- recipes.default_price / bread_type_defaults.default_price stay only for the
-- still-live legacy orders UI during the Phase A transition.

create sequence if not exists products_code_seq;

create table products (
  id                   uuid primary key default gen_random_uuid(),
  code                 integer not null unique default nextval('products_code_seq'),  -- #N, immutable
  name                 text not null unique,
  cost_class           text not null check (cost_class in ('produced','assembled','resale')),
  category             text,                                     -- menu section / rough-cost bucket
  retail_price         numeric check (retail_price >= 0),        -- authoritative POS/menu price (USD)
  recipe_id            uuid references recipes            on delete set null,  -- produced cost basis
  flour_composition_id uuid references flour_compositions on delete set null,  -- produced default dough
  buy_price_usd        numeric check (buy_price_usd >= 0),       -- resale cost basis
  labor_cost_usd       numeric not null default 0 check (labor_cost_usd >= 0), -- rough prep (produced/assembled)
  archived_at          timestamptz,
  created_at           timestamptz default now(),
  -- Each class carries only the cost basis that makes sense for it.
  constraint products_class_shape check (
    (cost_class = 'resale'    and recipe_id is null and flour_composition_id is null) or
    (cost_class = 'assembled' and recipe_id is null and buy_price_usd is null)        or
    (cost_class = 'produced'  and buy_price_usd is null)
  )
);

-- Recursive bill-of-materials for assembled products. A component is either an
-- ingredient (grams × $/g) or another product (quantity × that product's unit
-- cost) — the recursion is resolved by a cost function added in slice 2.
create table product_bom (
  id                   uuid primary key default gen_random_uuid(),
  product_id           uuid not null references products on delete cascade,   -- the assembled parent
  component_kind       text not null check (component_kind in ('ingredient','product')),
  ingredient_id        uuid references ingredients on delete restrict,
  component_product_id uuid references products    on delete restrict,
  grams                numeric check (grams >= 0),     -- ingredient component
  quantity             numeric check (quantity >= 0),  -- product component (N of a sub-product)
  constraint bom_shape check (
    (component_kind = 'ingredient' and ingredient_id is not null and grams is not null
        and component_product_id is null) or
    (component_kind = 'product'    and component_product_id is not null and quantity is not null
        and ingredient_id is null)
  ),
  constraint bom_no_self check (component_product_id is distinct from product_id)
);

create index product_bom_product_idx on product_bom (product_id);

-- ── create_product: atomic header + BOM lines (mirrors create_receipt) ───────
create or replace function create_product(
  p_product jsonb,
  p_bom     jsonb
) returns uuid
language plpgsql
as $$
declare
  v_product_id uuid;
begin
  insert into products
    (name, cost_class, category, retail_price,
     recipe_id, flour_composition_id, buy_price_usd, labor_cost_usd)
  values (
    p_product->>'name',
    p_product->>'cost_class',
    nullif(p_product->>'category', ''),
    nullif(p_product->>'retail_price', '')::numeric,
    nullif(p_product->>'recipe_id', '')::uuid,
    nullif(p_product->>'flour_composition_id', '')::uuid,
    nullif(p_product->>'buy_price_usd', '')::numeric,
    coalesce(nullif(p_product->>'labor_cost_usd', '')::numeric, 0)
  )
  returning id into v_product_id;

  if p_bom is not null and jsonb_array_length(p_bom) > 0 then
    insert into product_bom
      (product_id, component_kind, ingredient_id, component_product_id, grams, quantity)
    select
      v_product_id,
      b.value->>'component_kind',
      nullif(b.value->>'ingredient_id', '')::uuid,
      nullif(b.value->>'component_product_id', '')::uuid,
      nullif(b.value->>'grams', '')::numeric,
      nullif(b.value->>'quantity', '')::numeric
    from jsonb_array_elements(p_bom) b;
  end if;

  return v_product_id;
end $$;

-- ── replace_product_bom: delete + re-insert the BOM (mirrors replace_recipe_parts) ─
-- No in-use lock: BOM edits only affect FUTURE cost snapshots (cost is frozen
-- onto each production batch / sale at the time it happens), so editing a BOM
-- never rewrites history. Always returns 0 (kept as integer for route symmetry).
create or replace function replace_product_bom(
  p_product_id uuid,
  p_bom        jsonb
) returns integer
language plpgsql
as $$
begin
  delete from product_bom where product_id = p_product_id;

  if p_bom is not null and jsonb_array_length(p_bom) > 0 then
    insert into product_bom
      (product_id, component_kind, ingredient_id, component_product_id, grams, quantity)
    select
      p_product_id,
      b.value->>'component_kind',
      nullif(b.value->>'ingredient_id', '')::uuid,
      nullif(b.value->>'component_product_id', '')::uuid,
      nullif(b.value->>'grams', '')::numeric,
      nullif(b.value->>'quantity', '')::numeric
    from jsonb_array_elements(p_bom) b;
  end if;

  return 0;
end $$;

-- ── Seed: one produced product per active recipe ─────────────────────────────
-- Additive, read-only against legacy. A recipe already carries a cost basis
-- (its parts), a bread type (recipes.type → category), and a price. Bread types
-- without a recipe, plus all resale/assembled items, are added manually later.
insert into products (name, cost_class, category, retail_price, recipe_id)
select r.name, 'produced', r.type,
       coalesce(r.default_price, btd.default_price),
       r.id
from recipes r
left join bread_type_defaults btd on btd.type = r.type
where r.archived_at is null;

-- ── RLS (same 2-person full-access policy as every table) ────────────────────
alter table products   enable row level security;
alter table product_bom enable row level security;

do $$ declare
  tbl text;
begin
  foreach tbl in array array['products','product_bom'] loop
    execute format(
      'create policy "authenticated_full_access" on %I
       for all using (auth.role() = ''authenticated'')
       with check (auth.role() = ''authenticated'')',
      tbl
    );
  end loop;
end $$;

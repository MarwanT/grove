-- ── Café menu: managed sections + product menu-visibility (2026-07-28) ────────
--
-- The POS must carry the full café menu grouped into ordered sections (Sandwiches,
-- Pizzas, Beverages, Loaves…). The old free-text products.category can't hold a
-- display order or be renamed/archived safely, so it's replaced by a managed
-- menu_sections table (same sequence-coded + archived_at pattern as stores) that
-- products reference by FK. menu_visible hides internal building blocks (a dough or
-- bread-base sub-product used only inside a sandwich BOM) from the counter grid.

create sequence if not exists menu_sections_code_seq;

create table if not exists menu_sections (
  id          uuid primary key default gen_random_uuid(),
  code        integer not null unique default nextval('menu_sections_code_seq'),
  name        text not null unique,
  sort_order  integer not null default 0,
  archived_at timestamptz,
  created_at  timestamptz default now()
);
create index if not exists menu_sections_sort_idx on menu_sections (sort_order, name);

-- Products: a managed section (POS grouping + order) replaces free-text category;
-- menu_visible keeps building-block sub-products out of the POS. Both columns are
-- class-agnostic, so products_class_shape is untouched. FK is ON DELETE SET NULL
-- (archiving/removing a section never orphans a product — it falls back to "Other").
alter table products
  add column if not exists section_id   uuid references menu_sections on delete set null,
  add column if not exists menu_visible boolean not null default true;
create index if not exists products_section_idx on products (section_id);
alter table products drop column if exists category;

-- create_product lists its insert columns explicitly, so it must learn the two new
-- columns (and stop referencing the dropped category) or UI-created products would
-- silently get no section.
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

-- RLS: same blanket authenticated policy as every other table. Drop-then-create so a
-- re-run (e.g. after an out-of-band manual apply) doesn't trip on an existing policy.
alter table menu_sections enable row level security;
drop policy if exists "authenticated_full_access" on menu_sections;
create policy "authenticated_full_access" on menu_sections
  for all using (auth.role() = 'authenticated')
  with check (auth.role() = 'authenticated');

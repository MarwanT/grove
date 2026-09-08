-- ── Receipt line "kind": ingredient vs supply ────────────────────────────────
--
-- Not every receipt line is an ingredient. A "supply" line (utensils, tools,
-- packaging, cleaning stuff) is a pure expense — a description + quantity +
-- price, with no grams, no stock, and no place in recipe cost. getCurrentStock
-- and the ingredient_prices view already ignore any line without an
-- ingredient_id, so supply lines stay out of stock/cost automatically; this
-- migration just gives a line an explicit kind + a description field.

alter table receipt_items
  add column if not exists kind        text not null default 'ingredient'
    check (kind in ('ingredient','supply')),
  add column if not exists description text;

-- Supply lines have no weight — relax NOT NULL. The existing `weight_g > 0`
-- check still holds for non-null values (a NULL satisfies a CHECK).
alter table receipt_items alter column weight_g drop not null;

-- Shape guard. Deliberately does NOT reference ingredient_id: that FK is
-- `on delete set null`, so requiring it non-null for ingredient lines would
-- make deleting an ingredient trip this constraint. weight_g is never nulled
-- by anything, so it's the safe discriminator.
alter table receipt_items drop constraint if exists receipt_items_kind_shape;
alter table receipt_items
  add constraint receipt_items_kind_shape check (
    (kind = 'ingredient' and weight_g   is not null) or
    (kind = 'supply'     and description is not null)
  );

-- Recreate the price view guarding supply rows out explicitly (they'd resolve
-- to NULL price anyway, but be unambiguous).
create or replace view ingredient_prices as
with in_stock_avg as (
  select ri.ingredient_id,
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
select i.id as ingredient_id, i.name,
       coalesce(s.price_per_gram, l.price_per_gram, 0) as price_per_gram
from ingredients i
left join in_stock_avg s on s.ingredient_id = i.id
left join latest_price l on l.ingredient_id = i.id;

-- Update create_receipt to carry kind + description and a nullable weight.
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

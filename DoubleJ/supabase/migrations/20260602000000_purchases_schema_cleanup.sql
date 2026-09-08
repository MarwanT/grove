-- ── Purchases schema cleanup + depletion-aware ingredient_prices ────────────
--
-- 1. Rename purchases.unit_price_usd → total_price_usd. The column always
--    stored the *total* purchase cost (all units + delivery folded in)
--    despite the "unit_price" name — the ingredient_prices view formula
--    only yields correct $/g if the numerator is total cost. Rename
--    matches reality.
--
-- 2. Drop purchases.additional_cost_usd. It was always 0 in migrated data;
--    the user's mental model is "one all-in total cost per purchase", so
--    new purchases fold delivery / taxes into total_price_usd directly.
--
-- 3. Add ingredients.low_stock_threshold_g — nullable per-ingredient
--    low-stock alert threshold (Phase 2.10 stock alerts).
--
-- 4. Recreate ingredient_prices with a depletion fallback. Previously,
--    when every batch of an ingredient hit remaining=0, the view returned
--    0 — silently breaking new-bread ingredient cost snapshots. Now it
--    falls back to the most recent purchase's $/g; only ingredients with
--    no purchases at all return 0.

-- Drop the view first — both the rename and the drop-column below would
-- otherwise be blocked by view-dependency on the old column names.
drop view if exists ingredient_prices;

-- Rename is guarded so re-runs after a partial apply don't fail.
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_name = 'purchases' and column_name = 'unit_price_usd'
  ) then
    alter table purchases rename column unit_price_usd to total_price_usd;
  end if;
end $$;

alter table purchases drop column if exists additional_cost_usd;

alter table ingredients
  add column if not exists low_stock_threshold_g numeric check (low_stock_threshold_g >= 0);

create or replace view ingredient_prices as
with in_stock_avg as (
  select
    p.ingredient_id,
    avg(p.total_price_usd / (p.weight_g * p.quantity)) as price_per_gram
  from purchases p
  where p.remaining > 0
  group by p.ingredient_id
),
latest_price as (
  select distinct on (p.ingredient_id)
    p.ingredient_id,
    p.total_price_usd / (p.weight_g * p.quantity) as price_per_gram
  from purchases p
  order by p.ingredient_id, p.purchased_at desc, p.created_at desc
)
select
  i.id   as ingredient_id,
  i.name,
  coalesce(s.price_per_gram, l.price_per_gram, 0) as price_per_gram
from ingredients i
left join in_stock_avg s on s.ingredient_id = i.id
left join latest_price l on l.ingredient_id = i.id;

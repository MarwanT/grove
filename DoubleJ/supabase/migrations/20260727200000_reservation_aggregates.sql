-- ── Round-3 review: bound the reservation reads (2026-07-27) ──────────────────
--
-- The demand/in-production reads were fetch-all-then-filter-in-JS with no server
-- filter or limit — the exact unbounded pattern the round-2 pass moved OFF for the
-- revenue aggregates. order_items / bake_items grow forever (closed orders keep
-- their lines), so once a table crosses PostgREST's default max-rows (1000) an
-- UNORDERED page is truncated, silently dropping open lines → demand/reserved
-- undercount → under-baking. These aggregates push the filter into SQL and return
-- only the (small) live result set.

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

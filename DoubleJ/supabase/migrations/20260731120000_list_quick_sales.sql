-- Read-only: list completed QUICK (walk-in counter) sales for the sales-history view.
-- A quick sale is a sale with no order (order_id null) that no tab points at — order_id
-- null alone also matches table-checkout sales, so we anti-join against tabs.sale_id.
-- Returns each sale + its lines as jsonb (line name uses the products.name / custom
-- label / 'Custom item' fallback), newest first, windowed by p_since, capped by p_limit.
-- Mirrors the sales_revenue_cogs / top_products_by_revenue aggregate pattern; touches
-- no data and none of the money-writing RPCs.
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
  where s.order_id is null
    and not exists (select 1 from tabs t where t.sale_id = s.id)
    and (p_since is null or s.occurred_at >= p_since)
  order by s.occurred_at desc
  limit greatest(p_limit, 0)
$$;

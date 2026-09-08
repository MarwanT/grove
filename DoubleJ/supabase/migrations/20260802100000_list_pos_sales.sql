-- Read-only: list completed POS sales — walk-in quick sales AND table checkouts (incl.
-- split payments, once those exist) — for the UNIFIED sales history. Generalizes
-- list_quick_sales: keeps `order_id is null` (POS counter sales, not order deliveries)
-- and adds `superseded_at is null` (hide reopened/superseded versions), DROPS the tab
-- anti-join, and left-joins `tabs` for a nullable `tab_label` (null = walk-in; a table
-- sale carries its tab's name). One row per sale/payment, newest first, windowed by
-- p_since, capped by p_limit. Touches no data; mirrors the read-only aggregate pattern.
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

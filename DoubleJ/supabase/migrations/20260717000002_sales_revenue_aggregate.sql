-- ── Phase A · Review hardening — sales rollup aggregate (2026-07-17) ─────────
-- The stats "Sales (POS)" card summed sale rows in TS and inlined every sale id
-- into an `.in(...)` filter. That's fine at a few sales but grows unbounded on
-- the "All time" window (URL bloat + a silent truncation risk if PostgREST ever
-- caps rows). Push the rollup into one SQL aggregate: revenue, COGS, sale count,
-- item count for a half-open [from, to) window. Read-only; `stable`.
create or replace function sales_revenue_cogs(
  p_from timestamptz default null,
  p_to   timestamptz default null
) returns table (revenue numeric, cogs numeric, sale_count bigint, item_count numeric)
language sql stable as $$
  with win as (
    select id, total_usd
    from sales
    where (p_from is null or occurred_at >= p_from)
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

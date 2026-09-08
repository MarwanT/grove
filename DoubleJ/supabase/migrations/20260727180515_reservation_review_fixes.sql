-- ── Review fixes: server-authoritative handover + reconciled top-sellers (2026-07-27)
--
-- 1. record_sale (handover path). A handover carries an order_id and hands over
--    order_items. The qty comes from the CLIENT, which may be stale (another device
--    already handed the order over, or marked lines missing). The old code clamped
--    only fulfilled_qty; the sale_line, the -qty stock movement, and the revenue
--    ledger_entry still posted the raw client qty. With no unique constraint on
--    sales.order_id there is no order-level idempotency, so a stale/concurrent
--    handover DOUBLE-POSTED revenue and drove the finished-goods pool negative,
--    silently (fulfilled_qty stayed pinned, so nothing flagged it).
--
--    Fix: the server owns "how much is still open". For a handover, clamp each line's
--    posted qty to the row's live open remainder (qty - fulfilled_qty - missing_qty)
--    under a FOR UPDATE lock, skip lines with nothing open, and OVERWRITE the sale +
--    ledger totals with what actually posted (a stale client can neither over-fulfil,
--    over-decrement stock, nor over-report revenue). A pure walk-in sale (no order_id)
--    is unchanged — it still honours the client subtotal/discount/total verbatim.
--
-- 2. top_products_by_revenue: /stats fetched every in-window sale id and inlined them
--    into .in(...) — the unbounded pattern that silently truncates past ~1000 rows.
--    Made a SQL aggregate. It also now weights each line by the sale's total/subtotal
--    ratio so order-level discounts + package totals are allocated across lines, and
--    the column reconciles with the "Revenue" KPI (Σ sales.total_usd) beside it
--    instead of over-counting by the discount total.

create or replace function record_sale(p_sale jsonb, p_lines jsonb) returns uuid
language plpgsql as $$
declare
  v_sale_id  uuid := (p_sale->>'id')::uuid;
  v_order_id uuid := nullif(p_sale->>'order_id', '')::uuid;
  v_at       timestamptz := coalesce(nullif(p_sale->>'occurred_at', '')::timestamptz, now());
  v_rows     integer;
  rec        jsonb;
  v_product  uuid;
  v_qty      numeric;
  v_price    numeric;
  v_open     numeric;
  v_class    text;
  v_reason   text;
  v_posted   numeric := 0;   -- Σ posted qty × price, for the handover total override
begin
  insert into sales
    (id, occurred_at, currency, usd_lbp_rate, subtotal_usd, discount_usd, total_usd, order_id, note)
  values (
    v_sale_id, v_at,
    p_sale->>'currency',
    nullif(p_sale->>'usd_lbp_rate', '')::numeric,
    coalesce(nullif(p_sale->>'subtotal_usd', '')::numeric, 0),
    coalesce(nullif(p_sale->>'discount_usd', '')::numeric, 0),
    coalesce(nullif(p_sale->>'total_usd', '')::numeric, 0),
    v_order_id,
    nullif(p_sale->>'note', '')
  )
  on conflict (id) do nothing;

  get diagnostics v_rows = row_count;
  if v_rows = 0 then
    return v_sale_id;   -- idempotent replay: already recorded, do not re-post
  end if;

  for rec in select value from jsonb_array_elements(p_lines) loop
    v_product := (rec->>'product_id')::uuid;
    v_qty     := coalesce(nullif(rec->>'qty', '')::numeric, 0);
    if v_qty <= 0 then continue; end if;
    v_price   := coalesce(nullif(rec->>'unit_price_usd', '')::numeric, 0);

    -- Handover: the server owns the open remainder. Clamp the posted qty to it (under
    -- the row lock) so a stale/racing client can't post more than is actually open.
    if v_order_id is not null then
      select greatest(qty - fulfilled_qty - missing_qty, 0) into v_open
        from order_items
        where order_id = v_order_id and product_id = v_product
        for update;
      v_qty := least(v_qty, coalesce(v_open, 0));
      if v_qty <= 0 then continue; end if;   -- nothing open for this line: post nothing
    end if;

    insert into sale_lines (sale_id, product_id, qty, unit_price_usd, unit_cost_usd)
    values (
      v_sale_id, v_product, v_qty, v_price,
      coalesce(nullif(rec->>'unit_cost_usd', '')::numeric, 0)
    );

    select cost_class into v_class from products where id = v_product;
    if v_class = 'produced' then
      v_reason := case when v_order_id is not null then 'handover' else 'sale' end;
      insert into product_movements (product_id, qty, reason, order_id, occurred_at)
      values (v_product, -v_qty, v_reason, v_order_id, v_at);
    end if;

    if v_order_id is not null then
      update order_items set fulfilled_qty = fulfilled_qty + v_qty
        where order_id = v_order_id and product_id = v_product;
      v_posted := v_posted + v_qty * v_price;
    end if;
  end loop;

  -- Handover money is server-authoritative: overwrite the client-sent figures with
  -- what actually posted (no discount/package total path on a handover).
  if v_order_id is not null then
    update sales
      set subtotal_usd = v_posted, discount_usd = 0, total_usd = v_posted
      where id = v_sale_id;
  end if;

  -- Mark delivered only when the order HAS lines and every line is fully handed
  -- over (a line with missing_qty > 0 keeps fulfilled below qty, so it stays open).
  if v_order_id is not null
     and exists (select 1 from order_items where order_id = v_order_id)
     and not exists (select 1 from order_items where order_id = v_order_id and fulfilled_qty < qty) then
    update orders set delivered_at = coalesce(delivered_at, v_at) where id = v_order_id;
  end if;

  -- Revenue = what actually posted. For a walk-in that's the client total; for a
  -- handover it's v_posted. Skip a zero entry so a no-op re-handover leaves no noise.
  if coalesce(case when v_order_id is not null
                   then v_posted
                   else nullif(p_sale->>'total_usd', '')::numeric end, 0) > 0 then
    insert into ledger_entries
      (occurred_at, direction, category, amount_usd, currency, amount_original, usd_lbp_rate, sale_id, note)
    values (
      v_at, 'in', 'sale_revenue',
      case when v_order_id is not null
           then v_posted
           else coalesce(nullif(p_sale->>'total_usd', '')::numeric, 0) end,
      p_sale->>'currency',
      nullif(p_sale->>'amount_original', '')::numeric,
      nullif(p_sale->>'usd_lbp_rate', '')::numeric,
      v_sale_id,
      nullif(p_sale->>'note', '')
    );
  end if;

  return v_sale_id;
end $$;

-- Top products by POS revenue in a [from, to) window — Σ qty and Σ net line revenue
-- per product, ordered by revenue. Each line is weighted by the sale's total/subtotal
-- ratio so order-level discounts + package totals are allocated across its lines and
-- the column reconciles with the Σ sales.total_usd KPI. Aggregate in SQL (no unbounded
-- row fetch). subtotal_usd = 0 (all-free lines) falls back to gross, avoiding /0.
create or replace function top_products_by_revenue(
  p_from  timestamptz default null,
  p_to    timestamptz default null,
  p_limit integer     default 10
) returns table (product_id uuid, name text, qty numeric, revenue numeric)
language sql stable as $$
  select sl.product_id, p.name,
         sum(sl.qty)::numeric as qty,
         sum(
           sl.qty * sl.unit_price_usd
           * case when s.subtotal_usd > 0 then s.total_usd / s.subtotal_usd else 1 end
         )::numeric as revenue
  from sale_lines sl
  join sales s    on s.id = sl.sale_id
  join products p on p.id = sl.product_id
  where (p_from is null or s.occurred_at >= p_from)
    and (p_to   is null or s.occurred_at <  p_to)
  group by sl.product_id, p.name
  order by revenue desc
  limit greatest(p_limit, 0)
$$;

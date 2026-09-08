-- Custom (off-menu) lines: a tab/sale line can now stand for an ad-hoc item entered on
-- the spot — no product row. `product_id` becomes optional; a text `label` carries the
-- item's name. Custom lines have COGS 0 and draw no inventory; their revenue still counts
-- via the sale total. Menu lines are unchanged (product_id + one-line-per-product).

-- ── tab_items: product_id optional + label; keep one-line-per-product for menu items ──
alter table tab_items alter column product_id drop not null;
alter table tab_items add column if not exists label text;
alter table tab_items drop constraint if exists tab_items_tab_id_product_id_key;
create unique index if not exists tab_items_tab_product_uq
  on tab_items (tab_id, product_id) where product_id is not null;
alter table tab_items add constraint tab_items_product_or_label
  check (product_id is not null or label is not null);

-- ── sale_lines: product_id optional + label ──
alter table sale_lines alter column product_id drop not null;
alter table sale_lines add column if not exists label text;

-- ── record_sale: null-product-safe (skip products lookup + movement) + carry label ──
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
  rec          jsonb;
  v_product    uuid;
  v_qty        numeric;
  v_price      numeric;
  v_open       numeric;
  v_class      text;
  v_reason     text;
  v_posted     numeric := 0;
  v_amount     numeric;
  v_original   numeric;
begin
  if v_order_id is not null then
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
    return v_sale_id;
  end if;

  for rec in select value from jsonb_array_elements(p_lines) loop
    v_product := nullif(rec->>'product_id', '')::uuid;   -- null = custom off-menu line
    v_qty     := coalesce(nullif(rec->>'qty', '')::numeric, 0);
    if v_qty <= 0 then continue; end if;
    v_price   := coalesce(nullif(rec->>'unit_price_usd', '')::numeric, 0);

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
      v_posted := v_posted + v_qty * v_price;
    end if;
  end loop;

  if v_order_id is not null and v_posted <= 0 then
    delete from sales where id = v_sale_id;
    return v_sale_id;
  end if;

  if v_order_id is not null then
    update sales
      set subtotal_usd = v_posted, discount_usd = 0, total_usd = v_posted
      where id = v_sale_id;
  end if;

  if v_order_id is not null
     and exists (select 1 from order_items where order_id = v_order_id)
     and not exists (select 1 from order_items where order_id = v_order_id and fulfilled_qty < qty) then
    update orders set delivered_at = coalesce(delivered_at, v_at) where id = v_order_id;
  end if;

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

-- ── sync_tab: carry nullable product_id + label when replacing tab_items ──
create or replace function sync_tab(p_tab jsonb, p_items jsonb) returns text
language plpgsql as $$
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
  insert into tab_items (id, tab_id, product_id, qty, unit_price_usd, label)
  select (e->>'id')::uuid, v_id, nullif(e->>'product_id', '')::uuid,
         (e->>'qty')::numeric, nullif(e->>'unit_price_usd', '')::numeric,
         nullif(e->>'label', '')
  from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) e;

  return (select status from tabs where id = v_id);
end $$;

-- ── top_products_by_revenue: left join so custom lines aren't dropped (they bucket as
--    "Custom item"), keeping the column reconciled with Σ sales.total_usd ──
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
  where (p_from is null or s.occurred_at >= p_from)
    and (p_to   is null or s.occurred_at <  p_to)
  group by sl.product_id, coalesce(p.name, 'Custom item')
  order by revenue desc
  limit greatest(p_limit, 0)
$$;

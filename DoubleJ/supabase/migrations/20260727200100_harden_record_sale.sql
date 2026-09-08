-- ── Round-3 review: harden record_sale (2026-07-27) ──────────────────────────
--
-- Three fixes to the handover (order_id present) path; walk-in sales are unaffected:
--   a. Lock the order's item rows UP FRONT in a deterministic order (by product_id)
--      so two concurrent same-order handovers can't deadlock on opposite lock order.
--   b. Measure total open before inserting: a handover that can post nothing is a
--      true no-op — return without inserting a $0 sales row (which otherwise inflated
--      sale_count and tripped the delete guard).
--   c. Recompute amount_original from the actually-posted total for a handover, so a
--      future LBP-at-handover path can't leave a client-stale figure overstating the
--      (clamped) posted total. USD handovers stay null, as today.

create or replace function record_sale(p_sale jsonb, p_lines jsonb) returns uuid
language plpgsql as $$
declare
  v_sale_id    uuid := (p_sale->>'id')::uuid;
  v_order_id   uuid := nullif(p_sale->>'order_id', '')::uuid;
  v_at         timestamptz := coalesce(nullif(p_sale->>'occurred_at', '')::timestamptz, now());
  v_currency   text := p_sale->>'currency';
  v_rate       numeric := nullif(p_sale->>'usd_lbp_rate', '')::numeric;
  v_rows       integer;
  rec          jsonb;
  v_product    uuid;
  v_qty        numeric;
  v_price      numeric;
  v_open       numeric;
  v_open_total numeric := 0;
  v_class      text;
  v_reason     text;
  v_posted     numeric := 0;   -- Σ posted qty × price, for the handover total override
  v_amount     numeric;        -- revenue actually posted (handover: v_posted; walk-in: client total)
  v_original   numeric;        -- amount_original to store on the ledger entry
begin
  -- Handover: lock the order's lines up front in a stable order (no deadlock between
  -- concurrent same-order handovers) and measure open. Nothing open ⇒ true no-op:
  -- return without inserting a $0 sale row.
  if v_order_id is not null then
    perform 1 from order_items where order_id = v_order_id order by product_id for update;
    select coalesce(sum(greatest(qty - fulfilled_qty - missing_qty, 0)), 0)
      into v_open_total from order_items where order_id = v_order_id;
    if v_open_total <= 0 then
      return v_sale_id;
    end if;
  end if;

  insert into sales
    (id, occurred_at, currency, usd_lbp_rate, subtotal_usd, discount_usd, total_usd, order_id, note)
  values (
    v_sale_id, v_at, v_currency, v_rate,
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

    -- Handover: clamp the posted qty to the row's open remainder (rows already
    -- locked above), so a stale/racing client can't post more than is open.
    if v_order_id is not null then
      select greatest(qty - fulfilled_qty - missing_qty, 0) into v_open
        from order_items where order_id = v_order_id and product_id = v_product;
      v_qty := least(v_qty, coalesce(v_open, 0));
      if v_qty <= 0 then continue; end if;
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

  -- Handover money is server-authoritative: overwrite the client figures with what
  -- actually posted (no discount/package total path on a handover).
  if v_order_id is not null then
    update sales
      set subtotal_usd = v_posted, discount_usd = 0, total_usd = v_posted
      where id = v_sale_id;
  end if;

  -- Mark delivered only when the order HAS lines and every line is fully handed over.
  if v_order_id is not null
     and exists (select 1 from order_items where order_id = v_order_id)
     and not exists (select 1 from order_items where order_id = v_order_id and fulfilled_qty < qty) then
    update orders set delivered_at = coalesce(delivered_at, v_at) where id = v_order_id;
  end if;

  -- Revenue = what actually posted. amount_original tracks the posted total in the
  -- original currency (null unless LBP). Skip a zero entry so a no-op leaves no noise.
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

  return v_sale_id;
end $$;

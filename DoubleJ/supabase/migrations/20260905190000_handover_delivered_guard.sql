-- The delivered guard — the cancel guard's mirror (round 23 M3).
--
-- record_sale's handover branch refused a CANCELLED order (20260905090000) but not a
-- DELIVERED one: a stale device could post revenue and draw stock over another
-- device's "Mark delivered (no stock)" decision, with no verdict and no refusal. The
-- up-front order-row lock now reads both flags and raises ORDER_DELIVERED — placed,
-- like ORDER_CANCELLED, AFTER the idempotent-replay return: a committed handover's
-- lost-response retry keeps its replay answer ("same id => same answer"). One
-- accepted edge, documented in the function body: a retry of an all-clamped no-op on
-- a since-delivered order now 409s instead of repeating the silent no-op — nothing
-- was posted on either run.
--
-- (Round 23 M2's pre-merge detection ran against prod on 2026-09-05: ZERO wedged
-- rows on both the line-level and per-order predicates — no data repair needed.)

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
  v_superseded boolean;
  rec          jsonb;
  v_product    uuid;
  v_qty        numeric;
  v_price      numeric;
  v_open       numeric;
  v_class      text;
  v_reason     text;
  v_posted     numeric := 0;   -- Σ posted qty × price (handover total; can be 0 for a comp)
  v_posted_qty numeric := 0;   -- Σ posted qty — the "did anything post?" question is a
                               -- QUANTITY question; keying the no-op revert on dollars
                               -- half-reverted a fully-comped ($0) handover (round 22 M1)
  v_amount     numeric;        -- revenue actually posted (handover: v_posted; walk-in: client total)
  v_original   numeric;        -- amount_original to store on the ledger entry
  v_order_cancelled timestamptz;
  v_order_delivered timestamptz;
  v_order_missing   boolean := false;
begin
  -- Handover: lock the ORDER row first, then its lines in a stable order — one
  -- consistent orders→order_items lock order shared with update_order_lifecycle, so a
  -- concurrent Cancel and a handover serialize instead of racing. The lifecycle
  -- verdicts read here are RAISED only after the idempotent-replay return below:
  -- "same id ⇒ same answer" — a lost-response retry of a committed handover must keep
  -- getting its replay answer even if the order was cancelled in between.
  if v_order_id is not null then
    select cancelled_at, delivered_at into v_order_cancelled, v_order_delivered
      from orders where id = v_order_id for update;
    if not found then v_order_missing := true; end if;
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
    -- The replay verdict lives HERE — the one function both tab money paths share. A
    -- LIVE prior sale is a true idempotent replay: return its id, post nothing. A
    -- REOPEN-SUPERSEDED one is not "recorded" any more — its revenue and tip were
    -- reversed — so silently returning its id let a stale drain-retried checkout close
    -- the tab against the gutted sale and book nothing. The stale retry loses: the
    -- reopen is newer human intent; the caller gets a 409 and a human re-decides.
    -- Plain select-into, not STRICT: the handover no-op branch below deletes its own
    -- sales header, so a concurrent duplicate can find NO row — that too is a live
    -- replay (v_superseded null → no raise).
    select (s.superseded_at is not null) into v_superseded from sales s where s.id = v_sale_id;
    if coalesce(v_superseded, false) then
      raise exception 'SALE_SUPERSEDED';
    end if;
    return v_sale_id;   -- idempotent replay: already recorded, do not re-post
  end if;

  -- Lifecycle verdicts, AFTER the replay return (see the lock comment above): a FRESH
  -- handover against a deleted or cancelled order refuses — the fresh insert above
  -- rolls back with the exception. The server owns this rule because the client's
  -- render guards cannot see another device's Cancel (round 22 m1).
  if v_order_id is not null then
    if v_order_missing then raise exception 'ORDER_NOT_FOUND'; end if;
    if v_order_cancelled is not null then raise exception 'ORDER_CANCELLED'; end if;
    -- The cancel guard's mirror (round 23 M3): a stale device must not post revenue
    -- and draw stock over another device's "Mark delivered (no stock)" decision. The
    -- FULL handover is unharmed — its own delivered stamp happens after the lines
    -- post, and its lost-response retry returns at the replay verdict above. One
    -- accepted edge: a retry of a handover whose FIRST run took the all-clamped
    -- self-delete on a since-delivered order gets this 409 instead of a repeated
    -- silent no-op — money-safe both runs (nothing posted either time).
    if v_order_delivered is not null then raise exception 'ORDER_DELIVERED'; end if;
  end if;

  for rec in select value from jsonb_array_elements(p_lines) loop
    v_product := nullif(rec->>'product_id', '')::uuid;   -- null = custom off-menu line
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
      v_posted     := v_posted + v_qty * v_price;
      v_posted_qty := v_posted_qty + v_qty;
    end if;
  end loop;

  -- Handover that posted nothing — keyed on QUANTITY: every targeted line was already
  -- fulfilled/missing (a racing client), so every line clamp-skipped before writing
  -- anything. Only then is "no sale_lines/movements were written" true and the header
  -- delete a full revert. A fully-COMPED handover (real qty at $0) has v_posted = 0
  -- but v_posted_qty > 0 and deliberately POSTS — a comp is a real event: $0 sale with
  -- true COGS, stock drawn, order delivered ("the system should accept a $0 sale" —
  -- user decision 2026-09-04).
  if v_order_id is not null and v_posted_qty <= 0 then
    delete from sales where id = v_sale_id;
    return v_sale_id;
  end if;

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

  -- Tip: money to staff, not revenue — its own `tip` ledger category (counts toward the
  -- cash drawer, never toward revenue/margin). The no-op handover already returned above.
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

revoke all on function record_sale(jsonb, jsonb) from public, anon, authenticated;
grant execute on function record_sale(jsonb, jsonb) to service_role;

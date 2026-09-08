-- The orders path inherits the invariants (round 22 M1 + m1 + m2 + m3, SQL half).
--
-- record_sale: the posted-nothing self-delete now keys on posted QUANTITY, not
-- dollars — a fully-comped ($0) handover posts for real (sale + COGS + movements +
-- fulfilled + delivered) instead of half-reverting into a wedged order; and the
-- handover branch locks + reads the ORDER row first (one orders->order_items lock
-- order shared with update_order_lifecycle), raising ORDER_NOT_FOUND /
-- ORDER_CANCELLED only AFTER the idempotent-replay return so a lost-response retry
-- of a committed handover keeps its replay answer.
--
-- update_order_lifecycle: cancel/deliver/undo preconditions move into the owning
-- layer (they lived only in one device's React render). unmark_order_items_missing:
-- the decrement exit a write-off never had. mark_order_items_missing: recreated with
-- the same up-front ordered line lock as record_sale's sweep (deadlock hardening).
-- delete_demand_order: the two-transaction check-then-act becomes one locked check.
--
-- Every function carries its revoke/grant pair. NOTE (corrected, round 23 m3): the
-- 20260814120100 default-privileges statement did NOT reliably strip EXECUTE from
-- later functions — 20260831120000 measured a new function landing WITH
-- anon/authenticated EXECUTE, which is the reason that migration exists. The pairs
-- here are therefore load-bearing lockdowns, not belt: a new function without its
-- pair must be assumed EXPOSED until proven otherwise.

-- Set "missing" on one order's lines, capped so fulfilled_qty + missing_qty <= qty.
-- Returns rows MATCHED (not quantity written): the service compares it to the lines it
-- sent — a shortfall means an id no longer belongs to this order (re-minted by an edit
-- on another device) and surfaces as "this order changed — reload", never ok:true.
-- The up-front ordered lock mirrors record_sale's sweep so the two can't deadlock on
-- opposite line orders. Deliberately NOT guarded on order state — writing off lines is
-- bookkeeping, not money; the UI gates it.
create or replace function mark_order_items_missing(p_order_id uuid, p_lines jsonb) returns integer
language plpgsql as $$
declare rec jsonb; v_item uuid; v_add numeric; v_count integer := 0;
begin
  perform 1 from order_items where order_id = p_order_id order by product_id for update;
  for rec in select value from jsonb_array_elements(p_lines) loop
    v_item := (rec->>'order_item_id')::uuid;
    v_add  := coalesce(nullif(rec->>'qty', '')::numeric, 0);
    if v_add <= 0 then continue; end if;
    update order_items
      set missing_qty = least(qty - fulfilled_qty, missing_qty + v_add)
      where id = v_item and order_id = p_order_id;
    if found then v_count := v_count + 1; end if;
  end loop;
  return v_count;
end $$;

-- The decrement mirror — the exit mark_order_items_missing never had (round 22 m2: a
-- write-off locked Edit/Cancel/handover with no undo anywhere). Floor clamp at 0 (the
-- `missing_qty >= 0` check); the accounting check fulfilled+missing <= qty is the
-- ceiling and cannot be violated by a decrement. Same count contract as mark.
create or replace function unmark_order_items_missing(p_order_id uuid, p_lines jsonb) returns integer
language plpgsql as $$
declare rec jsonb; v_item uuid; v_sub numeric; v_count integer := 0;
begin
  perform 1 from order_items where order_id = p_order_id order by product_id for update;
  for rec in select value from jsonb_array_elements(p_lines) loop
    v_item := (rec->>'order_item_id')::uuid;
    v_sub  := coalesce(nullif(rec->>'qty', '')::numeric, 0);
    if v_sub <= 0 then continue; end if;
    update order_items
      set missing_qty = greatest(missing_qty - v_sub, 0)
      where id = v_item and order_id = p_order_id;
    if found then v_count := v_count + 1; end if;
  end loop;
  return v_count;
end $$;

-- The order lifecycle, owned by the server (round 22 m1: cancel/deliver/handover
-- exclusion lived only in one device's React render). Locks the orders row — the same
-- first lock record_sale's handover branch takes, so a Cancel and a handover serialize
-- to one winner and one clean verdict. Nulls leave a flag untouched. Preconditions:
--   cancel      requires not delivered  (ORDER_DELIVERED)
--   deliver     requires not cancelled  (ORDER_CANCELLED)
--   un-deliver  requires nothing fulfilled (ORDER_HANDED_OVER — a real handover moved
--               stock + revenue; nulling delivered_at would strand them)
--   un-cancel   has NO precondition ON PURPOSE: it is the only exit for any legacy
--               delivered+cancelled anomaly row — the healing path.
-- A PARTIAL handover followed by Cancel is allowed and meaningful: the remainder is
-- cancelled, the fulfilled lines and their sale stay booked.
create or replace function update_order_lifecycle(p_order_id uuid, p_delivered boolean, p_cancelled boolean) returns void
language plpgsql as $$
declare v_delivered timestamptz; v_cancelled timestamptz;
begin
  select delivered_at, cancelled_at into v_delivered, v_cancelled
    from orders where id = p_order_id for update;
  if not found then raise exception 'ORDER_NOT_FOUND'; end if;

  if p_cancelled is true and v_delivered is not null then
    raise exception 'ORDER_DELIVERED';
  end if;
  if p_delivered is true and v_cancelled is not null then
    raise exception 'ORDER_CANCELLED';
  end if;
  if p_delivered is false and exists (
    select 1 from order_items where order_id = p_order_id and fulfilled_qty > 0
  ) then
    raise exception 'ORDER_HANDED_OVER';
  end if;

  update orders set
    delivered_at = case when p_delivered is null then delivered_at
                        when p_delivered then coalesce(delivered_at, now()) else null end,
    cancelled_at = case when p_cancelled is null then cancelled_at
                        when p_cancelled then coalesce(cancelled_at, now()) else null end
    where id = p_order_id;
end $$;

-- Delete an order — the check-then-act the service used to do in two PostgREST
-- transactions, where a handover could commit between the sales count and the delete
-- (orphaning its sale into POS history as a walk-in via the on-delete-set-null FK).
-- One transaction: lock the row, re-check under the lock, delete (order_items cascade).
create or replace function delete_demand_order(p_order_id uuid) returns void
language plpgsql as $$
begin
  perform 1 from orders where id = p_order_id for update;
  if not found then raise exception 'ORDER_NOT_FOUND'; end if;
  if exists (select 1 from sales where order_id = p_order_id) then
    raise exception 'ORDER_HANDED_OVER';
  end if;
  delete from orders where id = p_order_id;
end $$;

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
  v_order_missing   boolean := false;
begin
  -- Handover: lock the ORDER row first, then its lines in a stable order — one
  -- consistent orders→order_items lock order shared with update_order_lifecycle, so a
  -- concurrent Cancel and a handover serialize instead of racing. The lifecycle
  -- verdicts read here are RAISED only after the idempotent-replay return below:
  -- "same id ⇒ same answer" — a lost-response retry of a committed handover must keep
  -- getting its replay answer even if the order was cancelled in between.
  if v_order_id is not null then
    select cancelled_at into v_order_cancelled from orders where id = v_order_id for update;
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
revoke all on function mark_order_items_missing(uuid, jsonb) from public, anon, authenticated;
grant execute on function mark_order_items_missing(uuid, jsonb) to service_role;
revoke all on function unmark_order_items_missing(uuid, jsonb) from public, anon, authenticated;
grant execute on function unmark_order_items_missing(uuid, jsonb) to service_role;
revoke all on function update_order_lifecycle(uuid, boolean, boolean) from public, anon, authenticated;
grant execute on function update_order_lifecycle(uuid, boolean, boolean) to service_role;
revoke all on function delete_demand_order(uuid) from public, anon, authenticated;
grant execute on function delete_demand_order(uuid) to service_role;

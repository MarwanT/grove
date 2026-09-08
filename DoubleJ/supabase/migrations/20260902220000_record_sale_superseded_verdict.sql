-- record_sale owns the replay verdict: a superseded sale id is NOT "recorded".
--
-- Round 19 M1: reopen_tab reverses a sale's revenue/tip and marks it superseded, but
-- record_sale's on-conflict replay treated ANY existing id as already-recorded and
-- returned it without posting. A drain-retried checkout whose first send committed,
-- with a reopen landing before the retry, therefore re-closed the tab against the
-- gutted sale: revenue deleted, never re-posted; inventory left with the reopen's
-- compensating movement and no matching draw; the client marked clean. Round 19 m5:
-- pay_tab_items' own retry guard had the same blind spot one layer up.
--
-- The verdict now lives in the ONE function both tab money paths share: on a replay,
-- record_sale re-reads the prior row — live -> return (unchanged idempotency),
-- superseded -> raise SALE_SUPERSEDED (the service maps it to a 409; the drained
-- retry parks at failed-on-closed, whose Reopen-to-fix exit already exists). Walk-in
-- and handover sales are unaffected: only reopen_tab writes superseded_at, and only
-- for tab sales. pay_tab_items' guard gains the superseded filter so it falls through
-- to the verdict instead of returning a dead id as success.
--
-- Also (round 19 m6): re-issue the house revoke pattern for checkout_tab (the prior
-- migration's `revoke execute ... from public` relied on ACL preservation) and add the
-- pair for record_sale, which until now was locked only by the 20260814120100 sweep.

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
  v_posted     numeric := 0;   -- Σ posted qty × price (handover total + no-op decision)
  v_amount     numeric;        -- revenue actually posted (handover: v_posted; walk-in: client total)
  v_original   numeric;        -- amount_original to store on the ledger entry
begin
  -- Handover: lock the order's lines up front in a stable order so two concurrent
  -- same-order handovers can't deadlock on opposite lock order.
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
      v_posted := v_posted + v_qty * v_price;
    end if;
  end loop;

  -- Handover that posted nothing (every targeted line was already fulfilled/missing
  -- by a racing client): undo the header so it neither trips the delete guard nor
  -- inflates sale_count. No sale_lines/movements were written, so this fully reverts.
  if v_order_id is not null and v_posted <= 0 then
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

CREATE OR REPLACE FUNCTION public.pay_tab_items(p_tab_id uuid, p_sale jsonb, p_lines jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
AS $function$
declare
  v_status    text;
  v_sale_id   uuid := (p_sale->>'id')::uuid;
  v_line      jsonb;
  v_have      numeric;
  v_remaining integer;
begin
  select status into v_status from tabs where id = p_tab_id for update;
  if v_status is null then raise exception 'Tab % not found', p_tab_id; end if;

  -- Retry guard FIRST (before the open-check): a retried request whose sale already posted —
  -- including the split that closed the tab — returns the same id instead of raising, so a
  -- lost-response re-tap is a true no-op (mirrors checkout_tab). Needs the client to send a
  -- stable p_sale.id. Superseded sales are NOT "recorded" (their money was reversed by a
  -- reopen) — without the filter this guard returned one as success with nothing posted;
  -- filtered, the replay falls through to record_sale's own verdict, which raises.
  if v_sale_id is not null and exists (select 1 from sales where id = v_sale_id and tab_id = p_tab_id
                                        and superseded_at is null) then
    return v_sale_id;
  end if;

  if v_status <> 'open' then raise exception 'This tab is not open.'; end if;

  -- Validate + lock each line against the tab's CURRENT qty (not the caller's stale read): the
  -- tab lock serializes concurrent pays, and this re-read rejects paying more than is left, so
  -- two devices can't over-draw the same tab. Runs before record_sale so a rejection rolls the
  -- whole transaction back with no sale posted.
  for v_line in select value from jsonb_array_elements(p_lines) loop
    select qty into v_have from tab_items
     where id = (v_line->>'tab_item_id')::uuid and tab_id = p_tab_id
     for update;
    if v_have is null then
      raise exception 'An item is no longer on this tab — reload and try again.';
    end if;
    if (v_line->>'qty')::numeric > v_have then
      raise exception 'Paying more than is on the tab.';
    end if;
  end loop;

  v_sale_id := record_sale(p_sale, p_lines);   -- server COGS, stock draw, revenue+tip ledger
  update sales set tab_id = p_tab_id where id = v_sale_id;

  -- Remove the paid quantities (keyed by tab_item id so custom + duplicate lines are
  -- unambiguous); drop any line that reaches zero. Delete FIRST so the update only touches
  -- surviving lines.
  for v_line in select value from jsonb_array_elements(p_lines) loop
    delete from tab_items
     where id = (v_line->>'tab_item_id')::uuid and tab_id = p_tab_id
       and qty <= (v_line->>'qty')::numeric;
    update tab_items
       set qty           = qty - (v_line->>'qty')::numeric,
           -- Paid units take their served status with them, mirroring drawQty on the
           -- client: pay for 2 of 3 with 2 carried out and the remaining one is NOT
           -- served. greatest() floors it; the clamp trigger caps it.
           delivered_qty = greatest(delivered_qty - (v_line->>'qty')::numeric, 0)
     where id = (v_line->>'tab_item_id')::uuid and tab_id = p_tab_id;
  end loop;

  -- Nothing left to pay → close the tab (its last split sale becomes tabs.sale_id).
  select count(*) into v_remaining from tab_items where tab_id = p_tab_id;
  if v_remaining = 0 then
    update tabs
       set status    = 'closed',
           closed_at = coalesce(nullif(p_sale->>'occurred_at', '')::timestamptz, now()),
           sale_id   = v_sale_id
     where id = p_tab_id;
  end if;

  return v_sale_id;
end $function$;

revoke all on function record_sale(jsonb, jsonb) from public, anon, authenticated;
grant execute on function record_sale(jsonb, jsonb) to service_role;
revoke all on function pay_tab_items(uuid, jsonb, jsonb) from public, anon, authenticated;
grant execute on function pay_tab_items(uuid, jsonb, jsonb) to service_role;
revoke all on function checkout_tab(uuid, jsonb, jsonb) from public, anon, authenticated;
grant execute on function checkout_tab(uuid, jsonb, jsonb) to service_role;

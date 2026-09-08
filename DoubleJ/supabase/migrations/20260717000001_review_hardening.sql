-- ── Phase A · Review hardening (2026-07-17) ──────────────────────────────────
-- Follow-up to the four-agent code review of the Phase-A build. The theme is
-- "the client retried but the server had already committed":
--
--  1. record_bake_production — gains an idempotency key. A production run now
--     carries a CLIENT-generated id recorded in `production_runs`; a replay with
--     the same id is a no-op, so a double-tap or a committed-but-errored retry
--     can no longer double-stock the pool or double the cost snapshot. It also
--     refuses to stock a cancelled bake. (record_sale already had this via its
--     client sale id; this brings production to parity.)
--  2. record_sale — clamp fulfilled_qty at the line's own qty (a racing second
--     handover can't push it past what was ordered), and only auto-mark an order
--     delivered when it actually HAS demand lines (an order with no order_items
--     was vacuously "delivered" before).
--
-- Scope note on the clamp: it keeps fulfilled_qty ≤ qty for sane demand math. The
-- sale/movement/ledger rows still record what each sale reported (a sale is
-- authoritative for revenue + stock); the retry double-post is prevented upstream
-- by reusing one sale id per handover, so on-conflict-do-nothing short-circuits.

-- ── production run idempotency ledger ────────────────────────────────────────
create table if not exists production_runs (
  id         uuid primary key,                                 -- CLIENT-generated idempotency key
  bake_id    uuid not null references bakes on delete cascade,
  created_at timestamptz not null default now()
);
alter table production_runs enable row level security;
create policy "authenticated_full_access" on production_runs
  for all using (auth.role() = 'authenticated')
  with check (auth.role() = 'authenticated');

-- ── record_bake_production — idempotent + cancelled-bake safe ────────────────
-- Signature gains p_run_id; drop the old 2-arg version so every caller passes it.
drop function if exists record_bake_production(uuid, jsonb);

create or replace function record_bake_production(p_bake_id uuid, p_run_id uuid, p_items jsonb) returns integer
language plpgsql as $$
declare
  rec jsonb; v_item_id uuid; v_delta numeric; v_ing numeric; v_over numeric;
  v_labor numeric; v_at timestamptz; v_product uuid; v_count integer := 0;
  v_status text; v_rows integer;
begin
  -- Never stock a cancelled bake (defense-in-depth; the UI already hides the control).
  if (select status from bakes where id = p_bake_id) = 'cancelled' then
    return 0;
  end if;

  -- Idempotency: record this run first. A replay with the same client id inserts
  -- 0 rows and early-returns, so the movements/snapshot below run at most once.
  insert into production_runs (id, bake_id) values (p_run_id, p_bake_id)
  on conflict (id) do nothing;
  get diagnostics v_rows = row_count;
  if v_rows = 0 then
    return 0;   -- already recorded this run — do not re-stock
  end if;

  for rec in select value from jsonb_array_elements(p_items) loop
    v_delta := coalesce(nullif(rec->>'produced_qty', '')::numeric, 0);
    if v_delta <= 0 then continue; end if;

    v_item_id := (rec->>'bake_item_id')::uuid;
    v_ing   := coalesce(nullif(rec->>'ingredient_cost_usd', '')::numeric, 0);
    v_over  := coalesce(nullif(rec->>'overhead_cost_usd',   '')::numeric, 0);
    v_labor := coalesce(nullif(rec->>'labor_cost_usd',      '')::numeric, 0);
    v_at    := coalesce(nullif(rec->>'produced_at', '')::timestamptz, now());

    update bake_items set
      produced_qty        = produced_qty + v_delta,
      ingredient_cost_usd = coalesce(ingredient_cost_usd, 0) + v_ing,
      overhead_cost_usd   = coalesce(overhead_cost_usd,   0) + v_over,
      labor_cost_usd      = coalesce(labor_cost_usd,      0) + v_labor,
      unit_cost_usd       = (coalesce(ingredient_cost_usd, 0) + v_ing
                           + coalesce(overhead_cost_usd,   0) + v_over
                           + coalesce(labor_cost_usd,      0) + v_labor)
                          / (produced_qty + v_delta),
      produced_at         = v_at
    where id = v_item_id and bake_id = p_bake_id
    returning product_id into v_product;

    if v_product is null then continue; end if;

    insert into product_movements (product_id, qty, reason, bake_id, occurred_at)
    values (v_product, v_delta, 'production', p_bake_id, v_at);
    v_count := v_count + 1;
  end loop;

  if not exists (select 1 from bake_items where bake_id = p_bake_id and produced_qty > 0) then
    v_status := 'planning';
  elsif exists (select 1 from bake_items where bake_id = p_bake_id and produced_qty < planned_qty) then
    v_status := 'in_progress';
  else
    v_status := 'done';
  end if;
  update bakes set status = v_status where id = p_bake_id and status <> 'cancelled';
  return v_count;
end $$;

-- ── record_sale — clamp fulfilled_qty + guard the delivered auto-mark ────────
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
  v_class    text;
  v_reason   text;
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

    insert into sale_lines (sale_id, product_id, qty, unit_price_usd, unit_cost_usd)
    values (
      v_sale_id, v_product, v_qty,
      coalesce(nullif(rec->>'unit_price_usd', '')::numeric, 0),
      coalesce(nullif(rec->>'unit_cost_usd', '')::numeric, 0)
    );

    select cost_class into v_class from products where id = v_product;
    if v_class = 'produced' then
      v_reason := case when v_order_id is not null then 'handover' else 'sale' end;
      insert into product_movements (product_id, qty, reason, order_id, occurred_at)
      values (v_product, -v_qty, v_reason, v_order_id, v_at);
    end if;

    -- Clamp so a racing/duplicate handover can't push fulfilled_qty past qty.
    if v_order_id is not null then
      update order_items
        set fulfilled_qty = least(qty, fulfilled_qty + v_qty)
        where order_id = v_order_id and product_id = v_product;
    end if;
  end loop;

  -- Mark delivered only when the order actually HAS lines and they're all fulfilled
  -- (an order with no order_items is no longer vacuously "delivered").
  if v_order_id is not null
     and exists (select 1 from order_items where order_id = v_order_id)
     and not exists (select 1 from order_items where order_id = v_order_id and fulfilled_qty < qty) then
    update orders set delivered_at = coalesce(delivered_at, v_at) where id = v_order_id;
  end if;

  insert into ledger_entries
    (occurred_at, direction, category, amount_usd, currency, amount_original, usd_lbp_rate, sale_id, note)
  values (
    v_at, 'in', 'sale_revenue',
    coalesce(nullif(p_sale->>'total_usd', '')::numeric, 0),
    p_sale->>'currency',
    nullif(p_sale->>'amount_original', '')::numeric,
    nullif(p_sale->>'usd_lbp_rate', '')::numeric,
    v_sale_id,
    nullif(p_sale->>'note', '')
  );

  return v_sale_id;
end $$;

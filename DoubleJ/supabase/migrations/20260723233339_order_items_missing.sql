-- ── Order reservations · Phase 2 — the "missing" (unfulfilled) outcome ────────
-- Orders are a SOFT reservation on the shared finished-goods pool: order customers
-- are served first, but a walk-in can still buy a reserved loaf. When an order then
-- can't be fulfilled (its loaf went to the walk-in, or the customer no-showed), the
-- baker marks it "missing" — releasing the order's claim so it drops out of open
-- demand, without writing any stock movement (the loaf was already sold or never made).
--
-- Per line: open = max(qty − fulfilled_qty − missing_qty, 0). An order reads
-- "Unfulfilled" (computed, no stored status) when any line has missing_qty > 0.

alter table order_items
  add column missing_qty numeric not null default 0 check (missing_qty >= 0);

-- A line can't have more accounted-for (delivered + written-off) than was ordered.
alter table order_items
  add constraint order_items_qty_accounting check (fulfilled_qty + missing_qty <= qty);

-- ── mark_order_items_missing: set missing on one order's lines, atomically ────
-- p_lines = [{order_item_id, qty}]. Each line's missing_qty is bumped by qty but
-- CAPPED at qty − fulfilled_qty, so fulfilled_qty + missing_qty ≤ qty always holds
-- (you can never mark more missing than is still open). Returns the lines touched.
create or replace function mark_order_items_missing(p_order_id uuid, p_lines jsonb) returns integer
language plpgsql as $$
declare
  rec     jsonb;
  v_item  uuid;
  v_add   numeric;
  v_count integer := 0;
begin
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

-- ── Lock line edits once anything is fulfilled OR marked missing ──────────────
-- "missing" is a recorded outcome; editing the lines would silently wipe it. Extend
-- the existing fulfilled-lock to also refuse when any line has missing_qty > 0.
create or replace function replace_order_items(p_order_id uuid, p_items jsonb) returns integer
language plpgsql as $$
declare v_locked integer;
begin
  select count(*) into v_locked
  from order_items where order_id = p_order_id and (fulfilled_qty > 0 or missing_qty > 0);
  if v_locked > 0 then return v_locked; end if;

  delete from order_items where order_id = p_order_id;
  if p_items is not null and jsonb_array_length(p_items) > 0 then
    insert into order_items (order_id, product_id, qty, unit_price_usd)
    select p_order_id, (it.value->>'product_id')::uuid,
      coalesce(nullif(it.value->>'qty', '')::numeric, 0),
      nullif(it.value->>'unit_price_usd', '')::numeric
    from jsonb_array_elements(p_items) it;
  end if;
  return 0;
end $$;

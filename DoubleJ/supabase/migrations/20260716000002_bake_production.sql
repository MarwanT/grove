-- ── Phase A · Slice 2 — Production into the finished-goods pool ───────────────
--
-- Keeps the bake lifecycle, makes it product-based. A bake (the existing `bakes`
-- row: dates + status) gains product-based plan/actual lines (`bake_items`).
-- Recording the bake stocks the pool: append `product_movements(+, 'production')`
-- with a per-batch cost snapshot (ingredient grams×price + gas overhead + product
-- labor), frozen at production time because ingredient_prices drift.
--
-- Produced products only (loaves). Assembled = made-to-order (costed at sale);
-- resale enters stock via purchase/adjustment. Ingredient stock is NOT decremented
-- (receipts count discrete units, not loose grams) — we snapshot cost only.
--
-- New product-based bakes have no `breads`, so `recompute_bake_status` and the
-- legacy per-loaf state endpoints never touch them; their status is managed here.

create table bake_items (
  id            uuid primary key default gen_random_uuid(),
  bake_id       uuid not null references bakes    on delete cascade,
  product_id    uuid not null references products on delete restrict,   -- must be cost_class='produced' (service+UI guard)
  planned_qty   numeric not null default 0 check (planned_qty  >= 0),
  produced_qty  numeric not null default 0 check (produced_qty >= 0),
  -- Cost snapshot, accumulated across (possibly partial) production runs:
  ingredient_cost_usd numeric check (ingredient_cost_usd >= 0),  -- Σ (recipe+flour grams) × produced_qty × price_per_gram
  overhead_cost_usd   numeric check (overhead_cost_usd   >= 0),  -- Σ additional_costs(role='overhead') × produced_qty
  labor_cost_usd      numeric check (labor_cost_usd      >= 0),  -- products.labor_cost_usd × produced_qty
  unit_cost_usd       numeric check (unit_cost_usd       >= 0),  -- (ingredient+overhead+labor) / produced_qty
  produced_at   timestamptz,
  created_at    timestamptz default now(),
  unique (bake_id, product_id)
);

create index bake_items_bake_idx on bake_items (bake_id);

-- ── plan_bake: atomic bake header + product-based plan lines ──────────────────
create or replace function plan_bake(
  p_bake  jsonb,
  p_items jsonb
) returns uuid
language plpgsql
as $$
declare
  v_bake_id uuid;
begin
  insert into bakes
    (status, planned_prep_at, planned_knead_at, planned_bake_at, planned_delivery_at, note)
  values (
    'planning',
    nullif(p_bake->>'planned_prep_at',     '')::date,
    nullif(p_bake->>'planned_knead_at',    '')::date,
    (p_bake->>'planned_bake_at')::date,                      -- required (bakes.planned_bake_at is not null)
    nullif(p_bake->>'planned_delivery_at', '')::date,
    nullif(p_bake->>'note', '')
  )
  returning id into v_bake_id;

  if p_items is not null and jsonb_array_length(p_items) > 0 then
    insert into bake_items (bake_id, product_id, planned_qty)
    select v_bake_id,
      (it.value->>'product_id')::uuid,
      coalesce(nullif(it.value->>'planned_qty', '')::numeric, 0)
    from jsonb_array_elements(p_items) it;
  end if;

  return v_bake_id;
end $$;

-- ── replace_bake_items: edit a plan pre-production ────────────────────────────
-- Refuses if any line is already produced (returns the produced-line count → 409),
-- else delete+reinsert the whole plan. Mirrors replace_recipe_parts' in-use lock.
create or replace function replace_bake_items(
  p_bake_id uuid,
  p_items   jsonb
) returns integer
language plpgsql
as $$
declare
  v_produced integer;
begin
  select count(*) into v_produced
  from bake_items where bake_id = p_bake_id and produced_qty > 0;

  if v_produced > 0 then
    return v_produced;   -- locked: some lines already produced
  end if;

  delete from bake_items where bake_id = p_bake_id;

  if p_items is not null and jsonb_array_length(p_items) > 0 then
    insert into bake_items (bake_id, product_id, planned_qty)
    select p_bake_id,
      (it.value->>'product_id')::uuid,
      coalesce(nullif(it.value->>'planned_qty', '')::numeric, 0)
    from jsonb_array_elements(p_items) it;
  end if;

  return 0;
end $$;

-- ── record_bake_production: stock the pool + snapshot cost (incremental) ───────
-- Each p_items entry is the amount produced NOW (a delta); produced_qty and the
-- cost snapshot accumulate, and one +delta product_movement is appended per line.
-- Supports partial production (produce some now, more later). Costs are computed
-- server-side and passed in — the RPC only stores/appends.
create or replace function record_bake_production(
  p_bake_id uuid,
  p_items   jsonb
) returns integer
language plpgsql
as $$
declare
  rec         jsonb;
  v_item_id   uuid;
  v_delta     numeric;
  v_ing       numeric;
  v_over      numeric;
  v_labor     numeric;
  v_at        timestamptz;
  v_product   uuid;
  v_count     integer := 0;
  v_status    text;
begin
  for rec in select value from jsonb_array_elements(p_items) loop
    v_delta := coalesce(nullif(rec->>'produced_qty', '')::numeric, 0);
    if v_delta <= 0 then
      continue;
    end if;

    v_item_id := (rec->>'bake_item_id')::uuid;
    v_ing     := coalesce(nullif(rec->>'ingredient_cost_usd', '')::numeric, 0);
    v_over    := coalesce(nullif(rec->>'overhead_cost_usd',   '')::numeric, 0);
    v_labor   := coalesce(nullif(rec->>'labor_cost_usd',      '')::numeric, 0);
    v_at      := coalesce(nullif(rec->>'produced_at', '')::timestamptz, now());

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

    if v_product is null then
      continue;   -- unknown line for this bake; skip
    end if;

    insert into product_movements (product_id, qty, reason, bake_id, occurred_at)
    values (v_product, v_delta, 'production', p_bake_id, v_at);

    v_count := v_count + 1;
  end loop;

  -- Derive the bake's status from its lines (respect a sticky 'cancelled').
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

-- ── RLS ──────────────────────────────────────────────────────────────────────
alter table bake_items enable row level security;
create policy "authenticated_full_access" on bake_items
  for all using (auth.role() = 'authenticated')
  with check (auth.role() = 'authenticated');

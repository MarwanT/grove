-- ── Phase A · Slice 4 — POS sales + Ledger + fulfillment ─────────────────────
-- Closes the reconciliation loop: a sale draws the finished-goods pool down,
-- posts revenue to the ledger, and — when tied to a demand order — sets
-- order_items.fulfilled_qty (which shrinks the "what to bake" board).
--
-- Header total/discount are INDEPENDENT of the line sum (assessment §4.5,
-- packages/comps: a comped $0 line still consumes stock). The whole RPC is
-- idempotent on the CLIENT-generated sale id, so the Slice-5 offline outbox can
-- replay without double-posting. Online-first; the Dexie/Serwist outbox is Slice 5.
--
-- Pool decrement is limited to directly-sold `produced` items this slice — resale
-- has no inventory-in yet, and assembled component-consumption is deferred. COGS
-- is still computed exactly for every class (in the ledger domain service) and
-- frozen onto sale_lines.unit_cost_usd.

create table sales (
  id            uuid primary key,                    -- CLIENT-generated (no default): idempotency key
  occurred_at   timestamptz not null default now(),
  currency      text not null check (currency in ('usd','lbp')),
  usd_lbp_rate  numeric check (usd_lbp_rate > 0),    -- set iff currency='lbp'
  subtotal_usd  numeric not null default 0 check (subtotal_usd >= 0),  -- Σ line totals (informational)
  discount_usd  numeric not null default 0 check (discount_usd >= 0),
  total_usd     numeric not null check (total_usd >= 0),               -- canonical charged amount → revenue
  order_id      uuid references orders on delete set null,             -- set when this sale fulfils an order
  note          text,
  created_at    timestamptz not null default now()
);

create table sale_lines (
  id             uuid primary key default gen_random_uuid(),
  sale_id        uuid not null references sales    on delete cascade,
  product_id     uuid not null references products on delete restrict,
  qty            numeric not null check (qty > 0),
  unit_price_usd numeric not null default 0 check (unit_price_usd >= 0),  -- 0 allowed (comp) while consuming stock
  unit_cost_usd  numeric not null default 0 check (unit_cost_usd  >= 0),  -- COGS snapshot at sale time (frozen)
  created_at     timestamptz not null default now()
);
create index sale_lines_sale_idx    on sale_lines (sale_id);
create index sale_lines_product_idx on sale_lines (product_id);

-- The money-in/out spine. Slice 4 posts only category='sale_revenue';
-- Phase B adds expense/payroll/owner categories against the same table.
create table ledger_entries (
  id              uuid primary key default gen_random_uuid(),
  occurred_at     timestamptz not null default now(),
  direction       text not null check (direction in ('in','out')),
  category        text not null,                                -- 'sale_revenue' now
  amount_usd      numeric not null check (amount_usd >= 0),     -- canonical
  currency        text check (currency in ('usd','lbp')),
  amount_original numeric,
  usd_lbp_rate    numeric,
  sale_id         uuid references sales on delete set null,     -- provenance
  note            text,
  created_at      timestamptz not null default now()
);
create index ledger_entries_occurred_idx on ledger_entries (occurred_at);

-- record_sale: atomic sale → sale_lines → pool decrement (produced only) →
-- fulfilled_qty (when order_id set) → ledger revenue. Idempotent on the client
-- sale id: a conflicting insert returns early without re-posting anything.
-- Mirrors record_bake_production's jsonb-loop shape; costs are computed in the
-- service (TS) and passed in as unit_cost_usd, never trusted from the browser.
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
    return v_sale_id;   -- idempotent replay: already recorded, do not re-post lines/movements/ledger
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

    -- draw the pool down for directly-sold produced items only
    select cost_class into v_class from products where id = v_product;
    if v_class = 'produced' then
      v_reason := case when v_order_id is not null then 'handover' else 'sale' end;
      insert into product_movements (product_id, qty, reason, order_id, occurred_at)
      values (v_product, -v_qty, v_reason, v_order_id, v_at);
    end if;

    -- fulfil the matching demand line, if this sale is tied to an order
    if v_order_id is not null then
      update order_items
        set fulfilled_qty = fulfilled_qty + v_qty
        where order_id = v_order_id and product_id = v_product;
    end if;
  end loop;

  -- mark the order delivered once every line is fully fulfilled
  if v_order_id is not null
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

-- ── RLS ──────────────────────────────────────────────────────────────────────
alter table sales          enable row level security;
alter table sale_lines     enable row level security;
alter table ledger_entries enable row level security;
do $$ declare tbl text;
begin
  foreach tbl in array array['sales','sale_lines','ledger_entries'] loop
    execute format(
      'create policy "authenticated_full_access" on %I
       for all using (auth.role() = ''authenticated'')
       with check (auth.role() = ''authenticated'')',
      tbl);
  end loop;
end $$;

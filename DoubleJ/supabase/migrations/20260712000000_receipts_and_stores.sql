-- ── Store receipts → ingredient inventory (restructure) ───────────────────────
--
-- Replaces the flat `purchases` ledger with a normalized model:
--   store → receipt (one store visit) → receipt_items (one bought ingredient).
--
-- Reset semantics: "buying history only". The old purchases rows are
-- intentionally discarded (dropping the table); ingredients, recipes, flour
-- compositions, and the frozen bread_ingredients cost snapshots are untouched.
-- Stock and cost stay DERIVED — receipt_items feeds getCurrentStock() and the
-- recreated ingredient_prices view exactly as purchases did, so saving a
-- receipt tops up inventory with no extra machinery.

-- Drop dependents first, then the old ledger.
drop view  if exists ingredient_prices;
drop table if exists purchases;

-- ── Stores (suppliers) ────────────────────────────────────────────────────────
-- Mirrors the recipes/customers pattern: immutable sequence-driven `code`
-- (user-visible as #N), nullable `archived_at` soft-delete. Pickers hide
-- archived; Settings can toggle them back.
create sequence if not exists stores_code_seq;
create table stores (
  id          uuid primary key default gen_random_uuid(),
  code        integer not null unique default nextval('stores_code_seq'),
  name        text not null unique,
  archived_at timestamptz
);

-- ── Receipt header ────────────────────────────────────────────────────────────
-- One row per store visit. `receipt_no` is sequence-driven (no read-max race
-- like the old batch_no flow). Currency + rate live here: a single shopping
-- trip is paid in one currency at one rate. `usd_lbp_rate` is required iff
-- currency = 'lbp' (enforced in the service / RPC, not a table constraint).
create sequence if not exists receipts_no_seq;
create table receipts (
  id           uuid primary key default gen_random_uuid(),
  receipt_no   integer not null unique default nextval('receipts_no_seq'),
  store_id     uuid not null references stores on delete restrict,
  purchased_at date not null,
  currency     text not null default 'usd' check (currency in ('usd','lbp')),
  usd_lbp_rate numeric check (usd_lbp_rate > 0),
  note         text,
  created_at   timestamptz default now()
);

-- ── Receipt line items ────────────────────────────────────────────────────────
-- Each is one bought ingredient — the former `purchases` row re-parented under
-- a receipt. `brand` stays per line (items on one bill differ); store/date/rate
-- moved to the header. `total_price_usd` is always stored so the derived view /
-- stock math is currency-agnostic; `line_price_lbp` is audit-only (the
-- user-entered LBP total for this line when the receipt is in LBP).
create table receipt_items (
  id              uuid primary key default gen_random_uuid(),
  receipt_id      uuid not null references receipts on delete cascade,
  ingredient_id   uuid references ingredients on delete set null,
  brand           text,
  weight_g        numeric  not null check (weight_g > 0),
  quantity        integer  not null default 1 check (quantity > 0),
  remaining       integer  not null default 1 check (remaining >= 0),
  line_price_lbp  numeric,
  total_price_usd numeric  not null check (total_price_usd >= 0)
);

create index if not exists receipt_items_receipt_id_idx    on receipt_items (receipt_id);
create index if not exists receipt_items_ingredient_id_idx on receipt_items (ingredient_id);

-- ── ingredient_prices (recreated over receipt_items) ─────────────────────────
-- Same math as before (avg $/g across in-stock lines, falling back to the most
-- recent receipt when everything is depleted, else 0). breads.ts and
-- reference.ts read this VIEW, not the underlying table, so they need no change.
create or replace view ingredient_prices as
with in_stock_avg as (
  select
    ri.ingredient_id,
    avg(ri.total_price_usd / (ri.weight_g * ri.quantity)) as price_per_gram
  from receipt_items ri
  where ri.remaining > 0
  group by ri.ingredient_id
),
latest_price as (
  select distinct on (ri.ingredient_id)
    ri.ingredient_id,
    ri.total_price_usd / (ri.weight_g * ri.quantity) as price_per_gram
  from receipt_items ri
  join receipts r on r.id = ri.receipt_id
  order by ri.ingredient_id, r.purchased_at desc, r.created_at desc
)
select
  i.id   as ingredient_id,
  i.name,
  coalesce(s.price_per_gram, l.price_per_gram, 0) as price_per_gram
from ingredients i
left join in_stock_avg s on s.ingredient_id = i.id
left join latest_price l on l.ingredient_id = i.id;

-- ── create_receipt: atomic header + line items ───────────────────────────────
-- Mirrors the replace_recipe_parts RPC precedent: does the whole write in one
-- transaction so a receipt is all-or-nothing. `p_receipt` carries the header
-- fields; `p_items` is a jsonb array of line items whose total_price_usd is
-- already computed by the service. Returns the new receipt id.
create or replace function create_receipt(
  p_receipt jsonb,
  p_items   jsonb
) returns uuid
language plpgsql
as $$
declare
  v_receipt_id uuid;
begin
  insert into receipts (store_id, purchased_at, currency, usd_lbp_rate, note)
  values (
    (p_receipt->>'store_id')::uuid,
    (p_receipt->>'purchased_at')::date,
    coalesce(p_receipt->>'currency', 'usd'),
    nullif(p_receipt->>'usd_lbp_rate', '')::numeric,
    nullif(p_receipt->>'note', '')
  )
  returning id into v_receipt_id;

  insert into receipt_items
    (receipt_id, ingredient_id, brand, weight_g, quantity, remaining, line_price_lbp, total_price_usd)
  select
    v_receipt_id,
    (it.value->>'ingredient_id')::uuid,
    nullif(it.value->>'brand', ''),
    (it.value->>'weight_g')::numeric,
    (it.value->>'quantity')::integer,
    (it.value->>'remaining')::integer,
    nullif(it.value->>'line_price_lbp', '')::numeric,
    (it.value->>'total_price_usd')::numeric
  from jsonb_array_elements(p_items) it;

  return v_receipt_id;
end $$;

-- ── Row Level Security (same 2-person full-access policy as every table) ──────
alter table stores        enable row level security;
alter table receipts      enable row level security;
alter table receipt_items enable row level security;

do $$ declare
  tbl text;
begin
  foreach tbl in array array['stores','receipts','receipt_items'] loop
    execute format(
      'create policy "authenticated_full_access" on %I
       for all using (auth.role() = ''authenticated'')
       with check (auth.role() = ''authenticated'')',
      tbl
    );
  end loop;
end $$;

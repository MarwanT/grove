-- Reopen & version a checked-out table. A checkout can be reopened for correction; the
-- current sale is SUPERSEDED (its revenue/tip ledger reversed + its produced-inventory draw
-- backed out) and the tab returns to editable. Re-checkout posts a fresh sale version. The
-- corrected (live) version is what every aggregate counts; superseded rows stay for audit.

-- ── sales: superseded flag + a tab back-link (so a table's versions are queryable) ──
alter table sales add column if not exists superseded_at timestamptz;              -- null = live version
alter table sales add column if not exists tab_id uuid references tabs on delete set null;
create index if not exists sales_tab_idx on sales (tab_id) where tab_id is not null;
-- backfill existing tab checkouts (tabs.sale_id → sales.tab_id)
update sales s set tab_id = t.id from tabs t where t.sale_id = s.id and s.tab_id is null;

-- ── reopen_tab: reverse the live sale + reopen the tab (idempotent) ──
create or replace function reopen_tab(p_tab_id uuid) returns void
language plpgsql as $$
declare
  v_status  text;
  v_sale_id uuid;
begin
  select status, sale_id into v_status, v_sale_id from tabs where id = p_tab_id for update;
  if v_status is null then
    raise exception 'Tab % not found', p_tab_id;
  end if;
  -- Only a closed tab with a live sale can be reopened; anything else is a no-op (replay-safe).
  if v_status <> 'closed' or v_sale_id is null then
    return;
  end if;

  -- Reverse revenue + tip (ledger rows carry sale_id — same handle amend_sale_tip uses).
  delete from ledger_entries where sale_id = v_sale_id and category in ('sale_revenue', 'tip');

  -- Reverse the inventory draw: a compensating +qty movement per PRODUCED line. Movements
  -- have no sale_id, so reconstruct from sale_lines; on-hand is a pure Σ qty, so +qty nets it.
  insert into product_movements (product_id, qty, reason, occurred_at, note)
  select sl.product_id, sl.qty, 'adjustment', now(), 'reopen reversal of sale ' || v_sale_id
  from sale_lines sl
  join products p on p.id = sl.product_id
  where sl.sale_id = v_sale_id and p.cost_class = 'produced';

  -- Keep the sale row + its lines for the audit/version trail; mark it superseded.
  update sales set superseded_at = now() where id = v_sale_id;

  -- Tab is editable again; it has no live sale until re-checkout.
  update tabs set status = 'open', sale_id = null, closed_at = null where id = p_tab_id;
end $$;

-- ── checkout_tab: stamp tab_id on each version so a table's history is queryable ──
create or replace function checkout_tab(p_tab_id uuid, p_sale jsonb, p_lines jsonb) returns uuid
language plpgsql as $$
declare
  v_status  text;
  v_sale_id uuid;
begin
  select status, sale_id into v_status, v_sale_id from tabs where id = p_tab_id for update;
  if v_status is null then
    raise exception 'Tab % not found', p_tab_id;
  end if;
  if v_status <> 'open' then
    return v_sale_id;   -- already closed/void: idempotent no-op
  end if;
  v_sale_id := record_sale(p_sale, p_lines);
  update sales set tab_id = p_tab_id where id = v_sale_id;
  update tabs set status = 'closed', closed_at = now(), sale_id = v_sale_id where id = p_tab_id;
  return v_sale_id;
end $$;

-- ── aggregates: exclude superseded (non-live) sale versions ──
create or replace function sales_revenue_cogs(
  p_from timestamptz default null,
  p_to   timestamptz default null
) returns table (revenue numeric, cogs numeric, sale_count bigint, item_count numeric)
language sql stable as $$
  with win as (
    select id, total_usd
    from sales
    where superseded_at is null
      and (p_from is null or occurred_at >= p_from)
      and (p_to   is null or occurred_at <  p_to)
  )
  select
    coalesce((select sum(total_usd) from win), 0)::numeric                    as revenue,
    coalesce((select sum(sl.qty * sl.unit_cost_usd)
              from sale_lines sl join win on win.id = sl.sale_id), 0)::numeric as cogs,
    (select count(*) from win)                                                as sale_count,
    coalesce((select sum(sl.qty)
              from sale_lines sl join win on win.id = sl.sale_id), 0)::numeric as item_count
$$;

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
  where s.superseded_at is null
    and (p_from is null or s.occurred_at >= p_from)
    and (p_to   is null or s.occurred_at <  p_to)
  group by sl.product_id, coalesce(p.name, 'Custom item')
  order by revenue desc
  limit greatest(p_limit, 0)
$$;

create or replace function list_quick_sales(
  p_since timestamptz default null,
  p_limit integer     default 1000
) returns table (
  id uuid, occurred_at timestamptz, currency text,
  total_usd numeric, discount_usd numeric, tip_usd numeric, note text, lines jsonb
) language sql stable as $$
  select s.id, s.occurred_at, s.currency, s.total_usd, s.discount_usd, s.tip_usd, s.note,
         coalesce((
           select jsonb_agg(
                    jsonb_build_object(
                      'qty',            sl.qty,
                      'name',           coalesce(p.name, sl.label, 'Custom item'),
                      'unit_price_usd', sl.unit_price_usd
                    ) order by sl.created_at
                  )
           from sale_lines sl
           left join products p on p.id = sl.product_id
           where sl.sale_id = s.id
         ), '[]'::jsonb) as lines
  from sales s
  where s.superseded_at is null
    and s.order_id is null
    and not exists (select 1 from tabs t where t.sale_id = s.id)
    and (p_since is null or s.occurred_at >= p_since)
  order by s.occurred_at desc
  limit greatest(p_limit, 0)
$$;

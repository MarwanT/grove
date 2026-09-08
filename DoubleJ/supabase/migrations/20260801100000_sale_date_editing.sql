-- Set & edit a sale's date.
--
-- Two needs going live: register a sale that physically happened on an earlier day
-- (backdate at checkout), and fix a wrong date on an already-recorded sale. The sale
-- date is `sales.occurred_at`, which drives /stats, the ledger, and history grouping.
--
-- Backdate-at-checkout for a quick sale already works (record_sale reads occurred_at
-- from the payload). This migration covers the two server gaps:
--   1. checkout_tab must stamp the tab's close day from the sale's date, not now() —
--      Tables history groups by tabs.closed_at, so the two would otherwise disagree.
--   2. amend_sale_date: re-date an existing sale (quick or tab) after the fact.

-- 1. Tab checkout: close day follows the sale's date (backdated tab lands on the right
--    day in BOTH Tables history (closed_at) and /stats (sales.occurred_at)).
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
  update tabs
     set status    = 'closed',
         closed_at = coalesce(nullif(p_sale->>'occurred_at', '')::timestamptz, now()),
         sale_id   = v_sale_id
   where id = p_tab_id;
  return v_sale_id;
end $$;

-- 2. Re-date a recorded sale. Moves the sale, its ledger entries (revenue + tip so
--    they count on the new day), and — for a tab sale — the tab's close day, keeping
--    Tables history aligned. NOTE: product_movements carry no sale_id and can't be
--    re-dated here; on-hand is a pure Σ qty (date-agnostic), so this is harmless. A
--    backdated NEW sale dates its movements correctly via record_sale; only amend
--    leaves them on the original day.
create or replace function amend_sale_date(p_sale_id uuid, p_occurred_at timestamptz) returns void
language plpgsql as $$
begin
  if p_occurred_at is null then
    raise exception 'A date is required';
  end if;

  perform 1 from sales where id = p_sale_id for update;
  if not found then
    raise exception 'Sale % not found', p_sale_id;
  end if;

  update sales          set occurred_at = p_occurred_at where id      = p_sale_id;
  update ledger_entries set occurred_at = p_occurred_at where sale_id = p_sale_id;
  update tabs           set closed_at   = p_occurred_at where sale_id = p_sale_id;
end $$;

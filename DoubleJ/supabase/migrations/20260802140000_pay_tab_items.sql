-- Split a bill: pay for a SUBSET of a tab's items now (some people pay for some items).
-- Posts one sale for the selected lines (tagged with tab_id, so it shows under the table
-- in the unified history), removes the paid quantities from the tab, and closes the tab
-- once nothing is left. Each split payment is a normal sale — no per-item paid state.
--
-- p_lines carries, per selected line: tab_item_id + qty (how many to pay) plus the
-- sale-line fields record_sale needs (product_id, label, unit_price_usd, unit_cost_usd).
-- record_sale reads the sale fields and ignores tab_item_id; the decrement loop reads
-- tab_item_id + qty. Idempotent on the client-minted p_sale.id (a retry is a no-op).
create or replace function pay_tab_items(p_tab_id uuid, p_sale jsonb, p_lines jsonb) returns uuid
language plpgsql as $$
declare
  v_status    text;
  v_sale_id   uuid := (p_sale->>'id')::uuid;
  v_line      jsonb;
  v_remaining integer;
begin
  select status into v_status from tabs where id = p_tab_id for update;
  if v_status is null      then raise exception 'Tab % not found', p_tab_id; end if;
  if v_status <> 'open'    then raise exception 'This tab is not open.'; end if;

  -- Retry guard: if this exact sale was already posted for this tab, don't re-decrement.
  if v_sale_id is not null and exists (select 1 from sales where id = v_sale_id and tab_id = p_tab_id) then
    return v_sale_id;
  end if;

  v_sale_id := record_sale(p_sale, p_lines);   -- server COGS, stock draw, revenue+tip ledger
  update sales set tab_id = p_tab_id where id = v_sale_id;

  -- Remove the paid quantities from the tab (keyed by tab_item id so custom + duplicate
  -- lines are unambiguous); drop any line that reaches zero.
  for v_line in select value from jsonb_array_elements(p_lines) loop
    -- Fully-paid line → remove it; partially-paid → decrement (stays > 0, honoring the
    -- tab_items qty>0 check). Delete FIRST so the update only touches surviving lines.
    delete from tab_items
     where id = (v_line->>'tab_item_id')::uuid and tab_id = p_tab_id
       and qty <= (v_line->>'qty')::numeric;
    update tab_items
       set qty = qty - (v_line->>'qty')::numeric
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
end $$;

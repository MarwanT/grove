-- checkout_tab revalidates its lines INSIDE the tab lock.
--
-- The service prices lines (unit cost included — the cost model lives in TS) from a read
-- taken BEFORE the lock; pay_tab_items re-checks per line inside its own lock, but
-- checkout_tab recorded p_lines verbatim. A checkout that waited out a concurrent split
-- payment's transaction therefore booked the stale full line set — the just-paid lines
-- landed in BOTH sales and the ledger recorded them twice.
--
-- The guard: the (tab_item_id, qty) set in p_lines must exactly equal the tab's current
-- items, or the function raises TAB_CHANGED and the caller re-prices from a fresh read
-- (the service maps it to a 409; a drained offline checkout parks at `failed` on a closed
-- tab, whose Reopen-to-fix exit already exists). checkoutTab now sends tab_item_id per
-- line; record_sale ignores the extra key. Payloads WITHOUT tab_item_id (pre-change
-- offline queues, dev-only) fail the guard deliberately — strict beats a legacy hole.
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

  -- The revalidation. Count equality + every priced line matching a live (id, qty) row
  -- is an exact set match (ids are unique), so nothing removed, added or re-quantified
  -- since pricing can be recorded.
  if (select count(*) from tab_items where tab_id = p_tab_id) <> jsonb_array_length(p_lines)
     or exists (
       select 1
       from jsonb_array_elements(p_lines) l
       left join tab_items ti
         on ti.id = (l->>'tab_item_id')::uuid and ti.tab_id = p_tab_id
       where ti.id is null or ti.qty <> (l->>'qty')::numeric
     )
  then
    raise exception 'TAB_CHANGED';
  end if;

  v_sale_id := record_sale(p_sale, p_lines);
  update sales set tab_id = p_tab_id where id = v_sale_id;
  -- Close day follows the sale's date (Tables history groups by closed_at) so a
  -- backdated tab lands on the same day here and in /stats (sales.occurred_at).
  update tabs
     set status    = 'closed',
         closed_at = coalesce(nullif(p_sale->>'occurred_at', '')::timestamptz, now()),
         sale_id   = v_sale_id
   where id = p_tab_id;
  return v_sale_id;
end $$;

revoke execute on function checkout_tab(uuid, jsonb, jsonb) from public;
grant execute on function checkout_tab(uuid, jsonb, jsonb) to service_role;

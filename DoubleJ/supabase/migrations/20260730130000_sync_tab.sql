-- ── Tab sync: mirror an offline-edited tab's state to the server (2026-07-30) ──
-- State-mirror only — NO sale, NO COGS (COGS is computed in TypeScript at checkout).
-- Upserts the tab by its client id and whole-tab-replaces its items (delete+reinsert),
-- so it converges no matter how many add/void/adjust ops happened offline. The route
-- posts the sale separately via checkoutTab (record_sale) when the tab is closed, so
-- this always mirrors the tab as OPEN with a null sale_id (never a dangling FK).
-- Idempotent: a tab the server already finalized (closed) short-circuits.

create or replace function sync_tab(p_tab jsonb, p_items jsonb) returns text
language plpgsql as $$
declare
  v_id     uuid := (p_tab->>'id')::uuid;
  v_status text;
begin
  select status into v_status from tabs where id = v_id for update;
  if v_status = 'closed' then
    return 'closed';   -- server already posted the sale: ignore late churn
  end if;

  insert into tabs (id, label, status, note, opened_at)
  values (
    v_id, p_tab->>'label', coalesce(p_tab->>'status', 'open'),
    nullif(p_tab->>'note', ''),
    coalesce(nullif(p_tab->>'opened_at', '')::timestamptz, now())
  )
  on conflict (id) do update
    set label     = excluded.label,
        note      = excluded.note,
        status    = case when tabs.status = 'open' then excluded.status else tabs.status end,
        closed_at = case when excluded.status = 'void' then now() else tabs.closed_at end;

  -- Whole-tab replace of the line set (item ids are client-generated + stable).
  delete from tab_items where tab_id = v_id;
  insert into tab_items (id, tab_id, product_id, qty, unit_price_usd)
  select (e->>'id')::uuid, v_id, (e->>'product_id')::uuid,
         (e->>'qty')::numeric, nullif(e->>'unit_price_usd', '')::numeric
  from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) e;

  return (select status from tabs where id = v_id);
end $$;

-- Per-unit delivery tracking on a tab.  Design: docs/tab-delivery-2026-08-25.md
--
-- A tab recorded what was ordered and owed, nothing about what actually reached the
-- table, so a missed line went unnoticed until the customer asked. `delivered_qty`
-- counts how many units of a line have gone out; `delivered_qty >= qty` means served.
--
-- A count rather than a `delivered_at` timestamp because tracking is per-unit: a line
-- that is half delivered has no single moment to record.

alter table tab_items
  add column if not exists delivered_qty numeric not null default 0
    check (delivered_qty >= 0);

-- Deliberately NOT `check (delivered_qty <= qty)`. sync_tab rewrites the whole item set
-- from the client on every sync; a hard upper bound would let one bad client value make
-- a tab permanently unsyncable, with no way to fix it from the device. Clamping on the
-- way in (below) self-heals instead.

-- ── sync_tab must carry the new column ───────────────────────────────────────
-- Recreated verbatim apart from delivered_qty. The delete+insert is the whole point of
-- the function: the IndexedDB tab is the source of truth while a tab is open, so any
-- column the client does not send back is wiped on the next sync. That is exactly why
-- delivery state lives on the client and travels in this payload.
create or replace function sync_tab(p_tab jsonb, p_items jsonb) returns text
language plpgsql as $$
declare
  v_id     uuid := (p_tab->>'id')::uuid;
  v_status text;
begin
  select status into v_status from tabs where id = v_id for update;
  if v_status = 'closed' then
    return 'closed';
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

  delete from tab_items where tab_id = v_id;
  insert into tab_items (id, tab_id, product_id, qty, unit_price_usd, label, delivered_qty)
  select (e->>'id')::uuid, v_id, nullif(e->>'product_id', '')::uuid,
         (e->>'qty')::numeric, nullif(e->>'unit_price_usd', '')::numeric,
         nullif(e->>'label', ''),
         -- Clamp rather than trust: never more delivered than ordered, never negative.
         least(
           greatest(coalesce(nullif(e->>'delivered_qty', '')::numeric, 0), 0),
           (e->>'qty')::numeric
         )
  from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) e;

  return (select status from tabs where id = v_id);
end $$;

revoke all on function sync_tab(jsonb, jsonb) from public, anon, authenticated;
grant execute on function sync_tab(jsonb, jsonb) to service_role;

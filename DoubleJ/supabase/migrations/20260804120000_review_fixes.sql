-- Money-path hardening from the branch code review.
--   pay_tab_items: (H1/L3) retry guard runs before the status check so a retried split — even
--     the one that CLOSED the tab — is a true no-op; (M1) re-validate each line against the
--     tab's CURRENT qty under a row lock so two devices can't over-draw a shared tab.
--   reopen_tab: (H2) restore the tab's items from the superseded sale when reopening leaves it
--     empty (a split deletes items as they're paid), keeping items ⇄ revenue symmetric.
-- Both are create-or-replace (no data migration). Function bodies mirrored into schema.sql.

create or replace function pay_tab_items(p_tab_id uuid, p_sale jsonb, p_lines jsonb) returns uuid
language plpgsql as $$
declare
  v_status    text;
  v_sale_id   uuid := (p_sale->>'id')::uuid;
  v_line      jsonb;
  v_have      numeric;
  v_remaining integer;
begin
  select status into v_status from tabs where id = p_tab_id for update;
  if v_status is null then raise exception 'Tab % not found', p_tab_id; end if;

  -- Retry guard FIRST (before the open-check): a retried request whose sale already posted —
  -- including the split that closed the tab — returns the same id instead of raising, so a
  -- lost-response re-tap is a true no-op (mirrors checkout_tab). Needs the client to send a
  -- stable p_sale.id.
  if v_sale_id is not null and exists (select 1 from sales where id = v_sale_id and tab_id = p_tab_id) then
    return v_sale_id;
  end if;

  if v_status <> 'open' then raise exception 'This tab is not open.'; end if;

  -- Validate + lock each line against the tab's CURRENT qty (not the caller's stale read): the
  -- tab lock serializes concurrent pays, and this re-read rejects paying more than is left, so
  -- two devices can't over-draw the same tab. Runs before record_sale so a rejection rolls the
  -- whole transaction back with no sale posted.
  for v_line in select value from jsonb_array_elements(p_lines) loop
    select qty into v_have from tab_items
     where id = (v_line->>'tab_item_id')::uuid and tab_id = p_tab_id
     for update;
    if v_have is null then
      raise exception 'An item is no longer on this tab — reload and try again.';
    end if;
    if (v_line->>'qty')::numeric > v_have then
      raise exception 'Paying more than is on the tab.';
    end if;
  end loop;

  v_sale_id := record_sale(p_sale, p_lines);   -- server COGS, stock draw, revenue+tip ledger
  update sales set tab_id = p_tab_id where id = v_sale_id;

  -- Remove the paid quantities (keyed by tab_item id so custom + duplicate lines are
  -- unambiguous); drop any line that reaches zero. Delete FIRST so the update only touches
  -- surviving lines.
  for v_line in select value from jsonb_array_elements(p_lines) loop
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
  if v_status <> 'closed' or v_sale_id is null then
    return;
  end if;

  -- Reverse revenue + tip (ledger rows carry sale_id — same handle amend_sale_tip uses).
  delete from ledger_entries where sale_id = v_sale_id and category in ('sale_revenue', 'tip');

  -- Reverse the inventory draw: a compensating +qty movement per PRODUCED line (movements
  -- have no sale_id, so reconstruct from sale_lines; on-hand is a pure Σ qty, so +qty nets it).
  insert into product_movements (product_id, qty, reason, occurred_at, note)
  select sl.product_id, sl.qty, 'adjustment', now(), 'reopen reversal of sale ' || v_sale_id
  from sale_lines sl
  join products p on p.id = sl.product_id
  where sl.sale_id = v_sale_id and p.cost_class = 'produced';

  -- Keep the sale row + lines for the audit/version trail; mark it superseded.
  update sales set superseded_at = now() where id = v_sale_id;

  -- Tab is editable again; it has no live sale until re-checkout.
  update tabs set status = 'open', sale_id = null, closed_at = null where id = p_tab_id;

  -- A split ("pay some now") DELETES each item as it's paid, so a fully-split tab reopens empty
  -- and reversing the revenue would strand the goods. Rebuild the tab from the sale we just
  -- superseded so items ⇄ revenue stay symmetric. No-op for a normal checkout (its items were
  -- never removed → the tab isn't empty → nothing is duplicated).
  if not exists (select 1 from tab_items where tab_id = p_tab_id) then
    insert into tab_items (tab_id, product_id, qty, unit_price_usd, label)
    select p_tab_id, sl.product_id, sl.qty, sl.unit_price_usd, sl.label
    from sale_lines sl
    where sl.sale_id = v_sale_id;
  end if;
end $$;

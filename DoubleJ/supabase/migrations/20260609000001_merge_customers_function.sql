-- ── merge_customers: atomic retarget + archive ───────────────────────────────
--
-- Consolidates a duplicate customer record (`p_source_id`) into the
-- canonical one (`p_target_id`). All in one transaction so the orders
-- and subscriptions can't end up half-moved.
--
-- Steps:
--   1. Guard: source != target, neither archived.
--   2. Apply caller-chosen field updates onto the target.
--      `p_field_updates` is a JSONB object whose keys are field names
--      from {name, phone, notes, kind, email, address}. A present key
--      overwrites (including null); absent keys leave the target as-is.
--   3. Retarget every order + subscription pointing at source.
--   4. Archive the source with `merged_into = target` so the row stays
--      as an audit pointer rather than disappearing.
--
-- Returns the moved-orders count + moved-subscriptions count so the UI
-- can surface a "3 subscriptions retargeted — review for duplicates"
-- hint. Idempotent on re-run (`create or replace`).

create or replace function merge_customers(
  p_source_id     uuid,
  p_target_id     uuid,
  p_field_updates jsonb
) returns table (orders_moved int, subs_moved int)
language plpgsql
as $$
declare
  v_source_archived timestamptz;
  v_target_archived timestamptz;
  v_orders_moved int;
  v_subs_moved   int;
begin
  if p_source_id = p_target_id then
    raise exception 'cannot merge customer into itself' using errcode = 'P0001';
  end if;

  select archived_at into v_source_archived from customers where id = p_source_id;
  if not found then
    raise exception 'source customer not found';
  end if;
  if v_source_archived is not null then
    raise exception 'source customer is already archived';
  end if;

  select archived_at into v_target_archived from customers where id = p_target_id;
  if not found then
    raise exception 'target customer not found';
  end if;
  if v_target_archived is not null then
    raise exception 'target customer is archived';
  end if;

  -- Apply allowed field updates to the target. A key being present
  -- (including `"key": null`) means "overwrite"; an absent key leaves
  -- the current value untouched.
  update customers c set
    name    = case when p_field_updates ? 'name'    then p_field_updates->>'name'    else c.name    end,
    phone   = case when p_field_updates ? 'phone'   then p_field_updates->>'phone'   else c.phone   end,
    notes   = case when p_field_updates ? 'notes'   then p_field_updates->>'notes'   else c.notes   end,
    kind    = case when p_field_updates ? 'kind'    then p_field_updates->>'kind'    else c.kind    end,
    email   = case when p_field_updates ? 'email'   then p_field_updates->>'email'   else c.email   end,
    address = case when p_field_updates ? 'address' then p_field_updates->>'address' else c.address end
  where c.id = p_target_id;

  with moved as (
    update orders set customer_id = p_target_id
    where customer_id = p_source_id
    returning 1
  )
  select count(*) into v_orders_moved from moved;

  with moved as (
    update customer_subscriptions set customer_id = p_target_id
    where customer_id = p_source_id
    returning 1
  )
  select count(*) into v_subs_moved from moved;

  update customers set
    archived_at = now(),
    merged_into = p_target_id
  where id = p_source_id;

  return query select v_orders_moved, v_subs_moved;
end $$;

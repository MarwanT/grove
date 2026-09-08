-- ── Atomic helpers: recompute_bake_status + reassign_bread ──────────────────
--
-- Both functions replace multi-statement JS flows with a single SQL
-- statement, closing the read-then-write races flagged in the P2.12
-- review. Idempotent (CREATE OR REPLACE).

-- recompute_bake_status — collapse the load-roster + compute + write
-- triple into one transactional call. Mirrors computeBakeStatus():
-- cancelled items are ignored; an empty live set returns 'planning';
-- otherwise 'done' (all live baked), 'in_progress' (any past ordered),
-- else 'planning'. A bake already at 'cancelled' is sticky — explicit
-- state set elsewhere; we never overwrite it here.
create or replace function recompute_bake_status(p_bake_id uuid)
returns text
language plpgsql
as $$
declare
  v_current text;
  v_next    text;
begin
  if p_bake_id is null then return null; end if;

  select status into v_current from bakes where id = p_bake_id;
  if v_current is null      then return null;        end if;
  if v_current = 'cancelled' then return v_current;  end if;

  v_next := case
    when not exists (
      select 1 from breads
      where bake_id = p_bake_id and state <> 'cancelled'
    ) then 'planning'
    when not exists (
      select 1 from breads
      where bake_id = p_bake_id and state <> 'cancelled' and state <> 'baked'
    ) then 'done'
    when exists (
      select 1 from breads
      where bake_id = p_bake_id and state <> 'cancelled' and state <> 'ordered'
    ) then 'in_progress'
    else 'planning'
  end;

  if v_next <> v_current then
    update bakes set status = v_next where id = p_bake_id;
  end if;
  return v_next;
end $$;

-- reassign_bread — single atomic block for "move this loaf to a new
-- customer's fresh order". Replaces the insert-order + update-bread
-- pair in /api/breads/[id]/reassign, closing the gap where the second
-- statement could fail and leave an empty orphan order.
--
-- Callers still pre-validate (customer exists, bread is not cancelled)
-- in JS so the error messages stay friendly; this function trusts
-- those checks and just does the writes.
create or replace function reassign_bread(
  p_bread_id    uuid,
  p_customer_id uuid,
  p_price       numeric,    -- null = keep current bread price
  p_user_id     uuid
) returns uuid
language plpgsql
as $$
declare
  v_next_order_number int;
  v_new_order_id      uuid;
begin
  select coalesce(max(order_number), 0) + 1
    into v_next_order_number
    from orders;

  insert into orders (order_number, customer_id, taken_by, ordered_at)
  values (v_next_order_number, p_customer_id, p_user_id, now())
  returning id into v_new_order_id;

  if p_price is null then
    update breads set order_id = v_new_order_id where id = p_bread_id;
  else
    update breads set order_id = v_new_order_id, price = p_price where id = p_bread_id;
  end if;

  return v_new_order_id;
end $$;

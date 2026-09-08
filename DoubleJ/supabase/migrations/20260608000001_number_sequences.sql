-- ── Auto-incrementing number columns ────────────────────────────────────────
--
-- Replace the racy `max(<col>)+1` + manual insert pattern with proper
-- Postgres sequences for orders.order_number, bakes.bake_number, and
-- breads.bread_number. Inserts can now omit the number entirely; the
-- default picks the next sequence value atomically. Also adds the
-- missing UNIQUE constraint on orders.order_number (bake_number and
-- bread_number already have it). Idempotent.

-- 1. UNIQUE on orders.order_number. Bake/bread numbers already have it.
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'orders_order_number_unique'
  ) then
    alter table orders add constraint orders_order_number_unique unique (order_number);
  end if;
end $$;

-- 2. Create each sequence starting after the current max, idempotently.
--    setval(..., false) leaves is_called=false so the very next nextval()
--    returns the supplied value rather than value+1.
do $$
declare v_max int;
begin
  select coalesce(max(order_number), 0) into v_max from orders;
  if not exists (select 1 from pg_class where relname = 'orders_order_number_seq') then
    execute format('create sequence orders_order_number_seq start with %s', v_max + 1);
  else
    perform setval('orders_order_number_seq', greatest(v_max + 1, 1), false);
  end if;
end $$;

do $$
declare v_max int;
begin
  select coalesce(max(bake_number), 0) into v_max from bakes;
  if not exists (select 1 from pg_class where relname = 'bakes_bake_number_seq') then
    execute format('create sequence bakes_bake_number_seq start with %s', v_max + 1);
  else
    perform setval('bakes_bake_number_seq', greatest(v_max + 1, 1), false);
  end if;
end $$;

do $$
declare v_max int;
begin
  select coalesce(max(bread_number), 0) into v_max from breads;
  if not exists (select 1 from pg_class where relname = 'breads_bread_number_seq') then
    execute format('create sequence breads_bread_number_seq start with %s', v_max + 1);
  else
    perform setval('breads_bread_number_seq', greatest(v_max + 1, 1), false);
  end if;
end $$;

-- 3. Default the columns to nextval().
alter table orders alter column order_number  set default nextval('orders_order_number_seq');
alter table bakes  alter column bake_number   set default nextval('bakes_bake_number_seq');
alter table breads alter column bread_number  set default nextval('breads_bread_number_seq');

-- 4. Drop the now-redundant max+1 step from reassign_bread.
create or replace function reassign_bread(
  p_bread_id    uuid,
  p_customer_id uuid,
  p_price       numeric,
  p_user_id     uuid
) returns uuid
language plpgsql
as $$
declare
  v_new_order_id uuid;
begin
  insert into orders (customer_id, taken_by, ordered_at)
  values (p_customer_id, p_user_id, now())
  returning id into v_new_order_id;

  if p_price is null then
    update breads set order_id = v_new_order_id where id = p_bread_id;
  else
    update breads set order_id = v_new_order_id, price = p_price where id = p_bread_id;
  end if;

  return v_new_order_id;
end $$;

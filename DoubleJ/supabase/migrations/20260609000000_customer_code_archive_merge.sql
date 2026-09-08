-- ── Customer code + email + address + archive + merged_into ─────────────────
-- ── Plus orders.delivery_address ─────────────────────────────────────────────
--
-- Adds an immutable user-visible `code` to customers (same shape as the
-- recipes / flour_compositions code from 20260608000002), two optional
-- contact fields (email + address), a soft-delete `archived_at`, and
-- the `merged_into` pointer used by the merge primitive to record
-- "this customer was consolidated into <target>". Also adds the
-- per-order delivery address override on `orders`.
--
-- Idempotent. Backfill orders codes by (created_at, id) so the oldest
-- customer becomes #1; the partial-prior-run guard preserves any code
-- already set.

alter table customers add column if not exists code        integer;
alter table customers add column if not exists email       text;
alter table customers add column if not exists address     text;
alter table customers add column if not exists archived_at timestamptz;
alter table customers add column if not exists merged_into uuid references customers(id) on delete set null;

alter table orders    add column if not exists delivery_address text;

-- Backfill customers.code deterministically; offset by existing max so
-- prior partial runs aren't overwritten.
do $$
declare v_offset int;
begin
  select coalesce(max(code), 0) into v_offset from customers where code is not null;
  update customers c
    set code = v_offset + sub.rn
    from (
      select id, row_number() over (order by created_at, id) as rn
      from customers
      where code is null
    ) sub
    where c.id = sub.id and c.code is null;
end $$;

create sequence if not exists customers_code_seq;

do $$
declare v_max int;
begin
  select coalesce(max(code), 0) into v_max from customers;
  perform setval('customers_code_seq', greatest(v_max + 1, 1), false);
end $$;

alter table customers alter column code set default nextval('customers_code_seq');
alter table customers alter column code set not null;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'customers_code_unique') then
    alter table customers add constraint customers_code_unique unique (code);
  end if;
end $$;

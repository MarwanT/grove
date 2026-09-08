-- ── Customer kinds + wholesale pricing (P2.12 Phase 1) ──────────────────────
--
-- Three new customer-relationship patterns need first-class support:
--   * Walk-in sales from internal Mallool stock
--   * Wholesale placement at a POS / grocery store
--   * Staff personal consumption (Marwan / Khalil eat what they bake)
--
-- This migration is additive:
--   * customers.kind tags each customer as individual | internal | wholesale | staff.
--     Existing rows default to 'individual' so no behavior changes on apply.
--   * recipes.wholesale_price + bread_type_defaults.wholesale_price hold the
--     per-loaf wholesale price (price-list-per-wholesaler is out of scope for
--     now). On apply they backfill to default_price so wholesale orders price
--     identically to retail until the user customizes them.
--   * Seeds "Mallool" (internal), "Marwan" (staff), "Khalil" (staff) as
--     customer rows, idempotent by name. The customers table has no unique
--     constraint on name so we use `where not exists` rather than `on conflict`.
--
-- Idempotent — safe to re-run.

do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_name = 'customers' and column_name = 'kind'
  ) then
    alter table customers
      add column kind text not null default 'individual'
        check (kind in ('individual','internal','wholesale','staff'));
  end if;
end $$;

do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_name = 'recipes' and column_name = 'wholesale_price'
  ) then
    alter table recipes add column wholesale_price numeric check (wholesale_price >= 0);
  end if;
end $$;

do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_name = 'bread_type_defaults' and column_name = 'wholesale_price'
  ) then
    alter table bread_type_defaults add column wholesale_price numeric check (wholesale_price >= 0);
  end if;
end $$;

update recipes
  set wholesale_price = default_price
  where wholesale_price is null and default_price is not null;

update bread_type_defaults
  set wholesale_price = default_price
  where wholesale_price is null and default_price is not null;

insert into customers (name, kind)
select 'Mallool', 'internal'
where not exists (select 1 from customers where name = 'Mallool');

insert into customers (name, kind)
select 'Marwan', 'staff'
where not exists (select 1 from customers where name = 'Marwan');

insert into customers (name, kind)
select 'Khalil', 'staff'
where not exists (select 1 from customers where name = 'Khalil');

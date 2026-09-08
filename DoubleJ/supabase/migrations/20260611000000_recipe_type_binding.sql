-- ── Recipe → bread-type binding (Plan B) ────────────────────────────────────
-- Adds a nullable `recipes.type` FK to bread_type_defaults so pickers can
-- filter recipes by the picker's current type and the pricing fallback
-- chain becomes explicit. Lazy backfill — column starts nullable so the
-- existing 14 recipes don't have to be retyped before this ships.
--
-- Extends the two Plan-A RPCs so:
--   * rename_bread_type cascades the new name into recipes.type
--   * delete_bread_type counts recipe references too (archive when used)

alter table recipes
  add column if not exists type text
  references bread_type_defaults(type) on delete set null;

create or replace function rename_bread_type(
  p_old text,
  p_new text
) returns void
language plpgsql
as $$
declare
  v_default_price   numeric;
  v_wholesale_price numeric;
  v_archived_at     timestamptz;
begin
  if p_new is null or btrim(p_new) = '' then
    raise exception 'new type name is empty' using errcode = 'P0001';
  end if;
  if p_old = p_new then
    raise exception 'new type name matches the old one' using errcode = 'P0001';
  end if;
  select default_price, wholesale_price, archived_at
    into v_default_price, v_wholesale_price, v_archived_at
    from bread_type_defaults where type = p_old;
  if not found then
    raise exception 'source bread type % not found', p_old using errcode = 'P0001';
  end if;
  if exists (select 1 from bread_type_defaults where type = p_new) then
    raise exception 'target bread type % already exists', p_new using errcode = '23505';
  end if;
  insert into bread_type_defaults (type, default_price, wholesale_price, archived_at)
  values (p_new, v_default_price, v_wholesale_price, v_archived_at);
  update breads                  set type         = p_new where type         = p_old;
  update customer_subscriptions  set default_type = p_new where default_type = p_old;
  update recipes                 set type         = p_new where type         = p_old;
  delete from bread_type_defaults where type = p_old;
end $$;

create or replace function delete_bread_type(p_type text)
returns integer
language plpgsql
as $$
declare
  v_bread_count  int;
  v_sub_count    int;
  v_recipe_count int;
  v_total        int;
begin
  select count(*) into v_bread_count  from breads                  where type         = p_type;
  select count(*) into v_sub_count    from customer_subscriptions  where default_type = p_type;
  select count(*) into v_recipe_count from recipes                 where type         = p_type;
  v_total := v_bread_count + v_sub_count + v_recipe_count;
  if v_total > 0 then return v_total; end if;
  delete from bread_type_defaults where type = p_type;
  return 0;
end $$;

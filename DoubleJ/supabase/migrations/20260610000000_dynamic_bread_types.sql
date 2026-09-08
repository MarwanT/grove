-- ── Dynamic bread types ─────────────────────────────────────────────────────
-- Drop the hardcoded CHECK constraints so users can add new types via the
-- Settings UI. bread_type_defaults becomes the source of truth. Two RPCs
-- handle the operations that span multiple tables atomically:
--   * rename_bread_type — cascade name change through breads + subs.
--   * delete_bread_type — preflight reference count; delete only when 0.

-- 1. Drop CHECKs.
alter table bread_type_defaults drop constraint if exists bread_type_defaults_type_check;
alter table customer_subscriptions drop constraint if exists customer_subscriptions_default_type_check;

-- 2. Soft delete flag.
alter table bread_type_defaults add column if not exists archived_at timestamptz;

-- 3. Rename a bread type by cascading the new name into every reference.
--    Done as insert(new) → update breads → update subs → delete(old) so
--    `breads.type` and `customer_subscriptions.default_type` always
--    reference a row that exists in bread_type_defaults (no orphan
--    window). When p_old has no references the cascade updates run as
--    no-ops; the delete still cleans up the source row.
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

  delete from bread_type_defaults where type = p_old;
end $$;

-- 4. Delete a bread type, but only when zero breads or subscriptions
--    reference it. Returns the in-use count when blocked (the API turns
--    a non-zero return into a 409 and the UI prompts archive instead);
--    returns 0 on a clean delete.
create or replace function delete_bread_type(p_type text)
returns integer
language plpgsql
as $$
declare
  v_bread_count int;
  v_sub_count   int;
  v_total       int;
begin
  select count(*) into v_bread_count from breads                  where type         = p_type;
  select count(*) into v_sub_count   from customer_subscriptions  where default_type = p_type;
  v_total := v_bread_count + v_sub_count;
  if v_total > 0 then
    return v_total;
  end if;
  delete from bread_type_defaults where type = p_type;
  return 0;
end $$;

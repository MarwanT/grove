-- ── Codes + archive on flour_compositions and recipes ───────────────────────
--
-- Adds an immutable user-visible `code` (sequence-driven integer,
-- unique) and a soft-delete `archived_at` (timestamptz, nullable) to
-- both flour_compositions and recipes. Code lets the user rename freely
-- without losing the stable identifier ("Composition #5"); archive
-- replaces delete so historical breads keep their references.
--
-- Idempotent — safe to re-run. Sequence pattern mirrors
-- 20260608000001_number_sequences.sql.

alter table flour_compositions add column if not exists code        integer;
alter table flour_compositions add column if not exists archived_at timestamptz;
alter table recipes            add column if not exists code        integer;
alter table recipes            add column if not exists archived_at timestamptz;

-- Backfill codes deterministically (by name, then id) and offset by
-- the existing max so partial-prior-run rows aren't overwritten.
do $$
declare v_offset int;
begin
  select coalesce(max(code), 0) into v_offset from flour_compositions where code is not null;
  update flour_compositions fc
    set code = v_offset + sub.rn
    from (
      select id, row_number() over (order by name, id) as rn
      from flour_compositions
      where code is null
    ) sub
    where fc.id = sub.id and fc.code is null;

  select coalesce(max(code), 0) into v_offset from recipes where code is not null;
  update recipes r
    set code = v_offset + sub.rn
    from (
      select id, row_number() over (order by name, id) as rn
      from recipes
      where code is null
    ) sub
    where r.id = sub.id and r.code is null;
end $$;

-- Sequences start just after the current max.
create sequence if not exists flour_compositions_code_seq;
create sequence if not exists recipes_code_seq;

do $$
declare v_max int;
begin
  select coalesce(max(code), 0) into v_max from flour_compositions;
  perform setval('flour_compositions_code_seq', greatest(v_max + 1, 1), false);
  select coalesce(max(code), 0) into v_max from recipes;
  perform setval('recipes_code_seq', greatest(v_max + 1, 1), false);
end $$;

-- Default + NOT NULL.
alter table flour_compositions alter column code set default nextval('flour_compositions_code_seq');
alter table recipes            alter column code set default nextval('recipes_code_seq');
alter table flour_compositions alter column code set not null;
alter table recipes            alter column code set not null;

-- Unique constraint (separate so it's idempotent independently of the
-- column-add above).
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'flour_compositions_code_unique') then
    alter table flour_compositions add constraint flour_compositions_code_unique unique (code);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'recipes_code_unique') then
    alter table recipes add constraint recipes_code_unique unique (code);
  end if;
end $$;

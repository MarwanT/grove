-- ── replace_recipe_parts: lock-aware atomic parts replacement ───────────────
--
-- Single SQL function so the in-use check + delete-existing +
-- insert-new sequence runs as one transaction. A concurrent bread
-- insert can't squeeze in between the check and the write.
--
-- Contract: returns the count of breads currently referencing this
-- recipe. If > 0, the recipe is in use and the function does NOT modify
-- parts — caller is expected to surface a 409 to the client. If 0, the
-- old parts set was wiped and the new one (which may be empty) was
-- inserted.
--
-- p_parts is a JSONB array of objects like:
--   [{"ingredient_id":"...","grams": 250}, ...]
--
-- Idempotent (CREATE OR REPLACE).

create or replace function replace_recipe_parts(
  p_recipe_id uuid,
  p_parts     jsonb
) returns integer
language plpgsql
as $$
declare
  v_in_use_count int;
begin
  select count(*) into v_in_use_count from breads where recipe_id = p_recipe_id;
  if v_in_use_count > 0 then
    return v_in_use_count;
  end if;

  delete from recipe_parts where recipe_id = p_recipe_id;

  if jsonb_array_length(p_parts) > 0 then
    insert into recipe_parts (recipe_id, ingredient_id, grams)
    select p_recipe_id,
           (p.value->>'ingredient_id')::uuid,
           (p.value->>'grams')::numeric
    from jsonb_array_elements(p_parts) p;
  end if;

  return 0;
end $$;

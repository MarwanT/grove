-- ── replace_flour_composition_parts: lock-aware atomic parts replacement ────
--
-- Sibling of replace_recipe_parts — same contract.
-- Returns the count of breads currently referencing this composition.
-- If > 0, parts are NOT modified (caller surfaces 409). Otherwise the
-- old parts set is wiped and the new one is inserted in the same
-- transaction.

create or replace function replace_flour_composition_parts(
  p_flour_composition_id uuid,
  p_parts                jsonb
) returns integer
language plpgsql
as $$
declare
  v_in_use_count int;
begin
  select count(*) into v_in_use_count from breads where flour_composition_id = p_flour_composition_id;
  if v_in_use_count > 0 then
    return v_in_use_count;
  end if;

  delete from flour_composition_parts where flour_composition_id = p_flour_composition_id;

  if jsonb_array_length(p_parts) > 0 then
    insert into flour_composition_parts (flour_composition_id, ingredient_id, grams)
    select p_flour_composition_id,
           (p.value->>'ingredient_id')::uuid,
           (p.value->>'grams')::numeric
    from jsonb_array_elements(p_parts) p;
  end if;

  return 0;
end $$;

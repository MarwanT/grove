-- ── Drop the "in-use" lock from recipe + flour-composition parts RPCs ───────
--
-- The earlier guard (FC Phase 3) was UX-only: cost + grams are already
-- snapshotted onto each bread at creation time
-- (`bread_ingredients` / `bread_overheads` / `bread_workers`), so
-- editing the recipe's parts later only affects FUTURE breads. The lock
-- prevented intentional formula tweaks for no data-integrity reason.
--
-- Both functions now always delete + re-insert the parts set. Return
-- type stays `integer` for backwards compat with callers that still
-- destructure `data`; the value is always 0.

create or replace function replace_recipe_parts(
  p_recipe_id uuid,
  p_parts     jsonb
) returns integer
language plpgsql
as $$
begin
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

create or replace function replace_flour_composition_parts(
  p_flour_composition_id uuid,
  p_parts                jsonb
) returns integer
language plpgsql
as $$
begin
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

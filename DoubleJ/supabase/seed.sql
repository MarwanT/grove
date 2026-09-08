-- Mallool seed data — ingredients, flour compositions, recipes, additional costs
-- Sourced from the Make & Bake Google Sheet (Categories tab, live read 2026-05-19)
-- Run after schema.sql

-- ── Ingredients ───────────────────────────────────────────────────────────────
insert into ingredients (name) values
  ('White Flour'),
  ('Brown Flour'),
  ('Iranian Flour'),
  ('Buckweat Flour'),
  ('Nigella'),
  ('Zaatar'),
  ('Oregano'),
  ('Coriander'),
  ('Flax'),
  ('Pumpkin'),
  ('Sunflower'),
  ('Olive'),
  ('Lemon Zest'),
  ('Curry'),
  ('Sundried Tomato'),
  ('Himalayan Salt'),
  ('Cumin')
on conflict (name) do nothing;

-- ── Flour compositions ────────────────────────────────────────────────────────
insert into flour_compositions (name) values
  ('Original'),
  ('Whole Dominant'),
  ('Fair'),
  ('Modernized'),
  ('Ancient'),
  ('Buckweat'),
  ('Whole')
on conflict (name) do nothing;

-- Parts (only non-zero quantities)
insert into flour_composition_parts (flour_composition_id, ingredient_id, grams)
select fc.id, i.id, p.grams
from (values
  ('Original',      'White Flour',    350),
  ('Original',      'Brown Flour',    150),
  ('Whole Dominant','White Flour',    150),
  ('Whole Dominant','Brown Flour',    350),
  ('Fair',          'White Flour',    250),
  ('Fair',          'Brown Flour',    250),
  ('Modernized',    'White Flour',    200),
  ('Modernized',    'Iranian Flour',  300),
  ('Ancient',       'White Flour',     50),
  ('Ancient',       'Iranian Flour',  450),
  ('Buckweat',      'Buckweat Flour', 500),
  ('Whole',         'Brown Flour',    500)
) as p(comp_name, ing_name, grams)
join flour_compositions fc on fc.name = p.comp_name
join ingredients i on i.name = p.ing_name
on conflict do nothing;

-- ── Recipes ───────────────────────────────────────────────────────────────────
insert into recipes (name) values
  ('Seeds haven'),
  ('NoRiander Haven'),
  ('Olive'),
  ('Blessed Zaatar'),
  ('Nigella'),
  ('Lebanese'),
  ('Palestinian'),
  ('Zaatar'),
  ('Lemon Zest'),
  ('Blessed Curry'),
  ('Sundried Tomato')
on conflict (name) do nothing;

-- Parts (only non-zero quantities, sourced from live Categories sheet)
insert into recipe_parts (recipe_id, ingredient_id, grams)
select r.id, i.id, p.grams
from (values
  ('Seeds haven',    'Nigella',        10),
  ('Seeds haven',    'Coriander',      10),
  ('Seeds haven',    'Flax',           10),
  ('Seeds haven',    'Pumpkin',        40),
  ('Seeds haven',    'Sunflower',      40),
  ('NoRiander Haven','Nigella',        10),
  ('NoRiander Haven','Flax',           10),
  ('NoRiander Haven','Pumpkin',        40),
  ('NoRiander Haven','Sunflower',      40),
  ('Olive',          'Olive',         180),
  ('Blessed Zaatar', 'Nigella',        10),
  ('Blessed Zaatar', 'Zaatar',         10),
  ('Nigella',        'Nigella',        10),
  ('Lebanese',       'Zaatar',         10),
  ('Lebanese',       'Olive',         180),
  ('Palestinian',    'Nigella',        10),
  ('Palestinian',    'Zaatar',         10),
  ('Palestinian',    'Olive',         180),
  ('Zaatar',         'Zaatar',         10),
  ('Lemon Zest',     'Lemon Zest',     10),
  ('Blessed Curry',  'Nigella',        10),
  ('Blessed Curry',  'Curry',           8),
  ('Sundried Tomato','Sundried Tomato',150)
) as p(recipe_name, ing_name, grams)
join recipes r on r.name = p.recipe_name
join ingredients i on i.name = p.ing_name
on conflict do nothing;

-- ── Additional costs ──────────────────────────────────────────────────────────
-- Gas is a real-world expense (displayed in customer-facing cost). The
-- Kneading / Baking fees are personnel pay snapshotted to bread_workers.
-- additional_costs has no unique key, so `on conflict do nothing` can't dedupe a
-- re-run — guard on emptiness so seeding twice doesn't create duplicate rows.
insert into additional_costs (label, amount_per_loaf, displayed, role)
select v.label, v.amount_per_loaf, v.displayed, v.role
from (values
  ('Gas',          0.50, true,  'overhead'),
  ('Kneading fee', 1.00, false, 'kneader'),
  ('Baking fee',   1.00, false, 'baker')
) as v(label, amount_per_loaf, displayed, role)
where not exists (select 1 from additional_costs a where a.label = v.label);

-- NOTE: the `bread_type_defaults` seed was removed here — that table was dropped
-- during the legacy bread-tracker retirement (2026-07) and no longer exists in the
-- schema (confirmed absent from schema.sql and from production).

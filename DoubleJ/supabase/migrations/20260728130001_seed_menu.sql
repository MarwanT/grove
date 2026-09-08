-- ── Seed the café menu from the printed menu (2026-07-28) ─────────────────────
-- Idempotent: sections upsert on their unique name; items upsert on the product's
-- unique name (never touching the immutable cost_class). Loaves are reconciled by
-- EXACT name only — the migration never creates or renames a produced product, so
-- it can't duplicate a loaf or sever its recipe/cost link. The unmatched loaves are
-- a short human mapping step handed off with this slice.

-- ── A. Sections (spaced sort_order leaves room to reorder in the UI) ──
insert into menu_sections (name, sort_order) values
  ('Sandwiches',              10),
  ('Pizzas',                  20),
  ('Platters',                30),
  ('Salads',                  40),
  ('Desserts',                50),
  ('Local Brews & Kombucha',  60),
  ('Fresh & Refreshing',      70),
  ('Wine',                    80),
  ('Coffee',                  90),
  ('Teas & Infusions',       100),
  ('Loaves',                 110),
  ('From the Hearth',        120)
on conflict (name) do update set sort_order = excluded.sort_order;

-- ── B. Café items — assembled (kitchen + brewed drinks) and resale (bottled) ──
-- Prices from the menu; cost stays 0 until BOMs / buy-prices are added later
-- (rough-first). assembled ⇒ recipe_id/buy_price stay null; resale ⇒ recipe/flour
-- null — both satisfy products_class_shape via the column defaults.
with items(name, cost_class, section_name, retail_price) as (
  values
    ('Bruschetta',                     'assembled', 'Sandwiches',             8),
    ('Goat Labne Eggplant Spread',     'assembled', 'Sandwiches',            10),
    ('Haloumi Pesto',                  'assembled', 'Sandwiches',            10),
    ('Mallool Special Sandwich',       'assembled', 'Sandwiches',            12),
    ('Napolitana Pizza',               'assembled', 'Pizzas',                11),
    ('Vegetarian Pizza',               'assembled', 'Pizzas',                12),
    ('Pepperoni Pizza',                'assembled', 'Pizzas',                13),
    ('Mallool Signature Pizza',        'assembled', 'Pizzas',                16),
    ('Grilled Seasonal Vegetables',    'assembled', 'Platters',               9),
    ('Grilled Halloumi',               'assembled', 'Platters',              10),
    ('Seasonal Salad',                 'assembled', 'Salads',                 7),
    ('Carob Molasses with Tahini',     'assembled', 'Desserts',               5),
    ('Babka Slice',                    'assembled', 'Desserts',               5),
    ('Almaza Beer',                    'resale',    'Local Brews & Kombucha',  4),
    ('Shaya Kombucha Small',           'resale',    'Local Brews & Kombucha',  6),
    ('Shaya Kombucha Big',             'resale',    'Local Brews & Kombucha',  9),
    ('Small Water Bottle',             'resale',    'Fresh & Refreshing',      1),
    ('Sparkling Water',                'resale',    'Fresh & Refreshing',      3),
    ('House Lemonade',                 'assembled', 'Fresh & Refreshing',      4),
    ('Wine Glass',                     'resale',    'Wine',                    7),
    ('Rose Wine Bottle',               'resale',    'Wine',                   26),
    ('White Wine Bottle',              'resale',    'Wine',                   26),
    ('Red Wine Bottle',                'resale',    'Wine',                   28),
    ('American Coffee',                'assembled', 'Coffee',                  4),
    ('Turkish Coffee Pot (4 servings)','assembled', 'Coffee',                  6),
    ('Italian Moka Pot Coffee',        'assembled', 'Coffee',                  8),
    ('Mallool Iced Coffee',            'assembled', 'Coffee',                  8),
    ('Turkish Coffee Pot (8 servings)','assembled', 'Coffee',                 12),
    ('Black Tea',                      'assembled', 'Teas & Infusions',        3),
    ('Green Tea',                      'assembled', 'Teas & Infusions',        3),
    ('Herbal Tea Infusion',            'assembled', 'Teas & Infusions',        3)
)
insert into products (name, cost_class, section_id, retail_price)
select i.name, i.cost_class, s.id, i.retail_price
from items i join menu_sections s on s.name = i.section_name
on conflict (name) do update
  set section_id = excluded.section_id;   -- only backfill the section on re-run;
                                          -- keep any price the user already edited (and cost_class)

-- ── C. Loaves + hearth — assign section + menu price to EXACT-name matches only ──
-- Existing produced products were seeded from internal recipe names that often
-- differ from the menu names; guessing would duplicate or mis-link. So only rows
-- whose name already equals the menu name are updated here.
with loaves(name, section_name, retail_price) as (
  values
    ('Plain',              'Loaves',           7),
    ('Zaatar',             'Loaves',           8),
    ('Lemon Zest',         'Loaves',           8),
    ('Nigella',            'Loaves',           8),
    ('Olive',              'Loaves',           9),
    ('Olive & Zaatar',     'Loaves',           9),
    ('Multi-Cereal',       'Loaves',           9),
    ('Garlic',             'Loaves',           9),
    ('Caramelized Onion',  'Loaves',           9),
    ('Indian',             'Loaves',           9),
    ('Sundried Tomatoes',  'Loaves',          11),
    ('Baguette',           'From the Hearth',  5),
    ('Babka Cake',         'From the Hearth', 13),
    ('Focaccia Bread',     'From the Hearth', 16)
)
update products p
  set section_id   = s.id,
      retail_price = l.retail_price
from loaves l
join menu_sections s on s.name = l.section_name
where p.name = l.name;

-- ── D. Building-block example — a hidden component to demo menu_visible ──
-- The sourdough base a sandwich is built on: in the catalog for BOM/cost, kept off
-- the POS counter. (produced with no recipe is legal — cost is 0 until wired.)
insert into products (name, cost_class, menu_visible)
values ('Sourdough sandwich base', 'produced', false)
on conflict (name) do nothing;

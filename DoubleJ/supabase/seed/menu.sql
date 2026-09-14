-- DoubleJ menu — host data, not a migration. Transcribed from "Menu QR/double-j-menu.pdf"
-- (4 pages, September 2026). Idempotent: re-running updates prices and sections by name.
-- Run against the local stack after `supabase db reset`, and once against production
-- before go-live:  psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/seed/menu.sql
--
-- Prices are USD (the POS books USD; LBP is a payment currency at the rate of the sale).
-- OPEN WITH THE OWNER — marked "provisional" below:
--   * Beverages are printed in LBP (100,000 / 50,000 / 90,000). They are seeded at a
--     90,000 LL/$ conversion and must be confirmed as USD prices.
--   * Almaza, juice and Perrier have no price on the menu: seeded hidden from the POS
--     until priced (Settings → Products → tick "Show on POS menu").
--   * The "Add" items are seeded as ordinary products in an Add-ons section, so an
--     extra is a line on the bill; the POS has no modifier concept.
-- Names keep the menu's wording; casing is normalised. Edit any of it in Settings → Products.
-- A re-run updates section, price and visibility by name and never un-archives a product or
-- section an owner archived in the app.

insert into menu_sections (name, sort_order) values
  ('Bites',      1),
  ('Burgers',    2),
  ('Wraps',      3),
  ('Sourdough',  4),
  ('Add-ons',    5),
  ('Desserts',   6),
  ('Beverages',  7)
on conflict (name) do update set sort_order = excluded.sort_order;

with items (section, name, price, visible) as (values
  -- Bites on the wheel
  ('Bites', 'Fries',                 3.00, true),
  ('Bites', 'Bacon and fries',       8.00, true),
  ('Bites', 'Roster cezo fries',     7.00, true),
  ('Bites', 'Truffle on the wheel',  6.50, true),
  ('Bites', 'Pizza fingers',         7.00, true),
  ('Bites', 'Chicken fingers',       6.00, true),
  ('Bites', 'Spicy balls',           5.00, true),
  ('Bites', 'Halloum bricks',        5.50, true),
  -- Burgers on the wheel
  ('Burgers', 'Lobnani',             5.50, true),
  ('Burgers', 'Nero chicken',       10.00, true),
  ('Burgers', 'Smart Joy',          10.00, true),
  ('Burgers', 'Km5',                13.00, true),
  ('Burgers', 'Double J',           12.00, true),
  ('Burgers', 'The J Blues',        11.50, true),
  ('Burgers', 'Spicy deed',         13.00, true),
  ('Burgers', 'Crazy Jazy',         11.00, true),
  ('Burgers', 'Truffle truck',      15.00, true),
  -- Wraps on wheels
  ('Wraps', 'Little Jay',            9.00, true),
  ('Wraps', 'Joyce chicken',        10.00, true),
  ('Wraps', 'Crispy king',           9.00, true),
  ('Wraps', 'En Joy the bite',      16.00, true),
  ('Wraps', 'Belly chicken wrap',   11.00, true),
  ('Wraps', 'The Tiger In',         12.00, true),
  -- Sourdough
  ('Sourdough', 'Red Head',         19.00, true),
  ('Sourdough', 'Malloul',          16.00, true),
  ('Sourdough', 'T4 chicken',       15.00, true),
  -- Add on the wheel
  ('Add-ons', 'Add bacon',           1.50, true),
  ('Add-ons', 'Add burger meat',     2.00, true),
  ('Add-ons', 'Add mozz pane',       2.00, true),
  ('Add-ons', 'Add halloumi pane',   2.00, true),
  ('Add-ons', 'Boost',               3.00, true),
  -- Desserts
  ('Desserts', 'J J chocolate rolls (3 pcs)', 8.00, true),
  -- Beverages — PROVISIONAL USD at 90,000 LL/$ (menu prints LBP); unpriced ones hidden
  ('Beverages', 'Soft drink can',    1.11, true),
  ('Beverages', 'Small water',       0.56, true),
  ('Beverages', 'Big water',         1.00, true),
  ('Beverages', 'Ice tea',           1.11, true),
  ('Beverages', 'Almaza',            null, false),
  ('Beverages', 'Juice',             null, false),
  ('Beverages', 'Perrier',           null, false)
)
insert into products (name, section_id, retail_price, menu_visible)
select i.name, s.id, i.price, i.visible
from items i join menu_sections s on s.name = i.section
on conflict (name) do update
  set section_id = excluded.section_id, retail_price = excluded.retail_price,
      menu_visible = excluded.menu_visible;

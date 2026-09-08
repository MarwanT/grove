# Migration: Google Sheet → Mallool

This folder holds the one-shot migration that moves all historical data out
of the **Make & Bake** Google Sheet and into the Supabase database that
powers `MalloolApp`.

> The app is the system of record going forward. The sheet becomes a
> read-only archive once the migration is done. The script is kept in the
> repo (rather than deleted after one run) so we can re-import after schema
> changes, fix data quirks discovered later, or replay a fresh sheet export
> during development.

---

## What `migrate_sheet.py` does

Reads `../../sheet/Make & Bake.xlsx` and inserts into Supabase in FK-safe
order:

| # | Table                | Source columns                                                                |
|---|----------------------|-------------------------------------------------------------------------------|
| 1 | `customers`          | Distinct values from Orders → *Bread Lover*                                   |
| 2 | `purchases`          | Purchases sheet (all columns)                                                 |
| 3 | `orders`             | Orders sheet, grouped by *Order ID*                                           |
| 4 | `breads`             | Orders sheet, one row per *Bread ID* (baker, type, state, dates, pricing)     |
| 5 | `bread_ingredients`  | Composition sheet (grams + cost per ingredient per bread)                     |

Reference tables — `ingredients`, `flour_compositions`, `recipes`,
`additional_costs`, and `bakers` — are **not** touched by the migration.
They are seeded once via `MalloolApp/supabase/seed.sql` (and `bakers` is
populated by hand once auth users exist). The script verifies these lookups
exist before doing any writes.

---

## Prerequisites (one-time setup)

Run these once before the first migration. None of them need to be repeated
when re-running.

### 1. Schema applied to Supabase

`MalloolApp/supabase/schema.sql` plus every file in
`MalloolApp/supabase/migrations/` must already be applied to the target
project. New migration files added to that folder must be applied (in date
order) before re-running the script.

### 2. Seed data loaded

`MalloolApp/supabase/seed.sql` populates ingredients, flour compositions,
recipes, and the gas cost. Re-running is safe — it uses `ON CONFLICT DO
NOTHING`.

### 3. Bakers linked to auth users

Each baker needs a row in `bakers` whose `id` matches their `auth.users.id`
and whose `name` matches the spelling used in the sheet's *Baker* column
(currently `Marwan` and `Khalil`).

```sql
INSERT INTO bakers (id, name) VALUES
  ('<marwan-auth-uuid>', 'Marwan'),
  ('<khalil-auth-uuid>', 'Khalil')
ON CONFLICT (id) DO NOTHING;
```

If a new baker appears in the sheet later, create the auth user + bakers
row **before** re-running, otherwise the script aborts with
"Bakers missing from bakers table".

### 4. `.env.local` has the secret key

The script connects with the Supabase **secret** key (not the publishable
key) so it can bypass RLS for bulk writes. Append to `MalloolApp/.env.local`:

```
MALLOOL_PROD_SECRET_KEY=sb_secret_...   # PRODUCTION key — these scripts only target prod
```

Find the value at **Supabase → Settings → API Keys → Secret keys**.
Treat it like a database password — never commit it, never expose in
client-side code.

### 5. Python environment

From `MalloolApp/`:

```sh
python3 -m venv .venv
.venv/bin/pip install -r scripts/requirements.txt
```

`.venv/` is gitignored. Recreate it on any new machine.

---

## First migration (initial run)

```sh
cd MalloolApp

# 1. Preview — touches nothing, prints what would happen
.venv/bin/python scripts/migrate_sheet.py --dry-run

# 2. Execute
.venv/bin/python scripts/migrate_sheet.py
```

Expected output (numbers will drift as the sheet grows):

```
Loaded: 162 bread rows, 562 composition rows, 48 purchases
Seeded lookups: 17 ingredients, 7 flour compositions, 11 recipes, 2 bakers

── Customers ──         36 distinct
── Purchases ──         skipped (app is source of truth — pass --seed-purchases to reimport from sheet)
── Orders + Breads ──   73 orders + 162 breads
── Bread ingredients ── 562 rows

✓ Done.
```

For the very first migration (cold reset), add `--seed-purchases` to
also import the historical Purchases tab; thereafter, the app is the
source of truth and the flag should stay off.

Verify in the app: visit `http://localhost:8888/demand` — you should see all
historical breads sorted newest first. Spot-check one order against the live
sheet (counts, prices, ingredients, state).

---

## Re-running (after sheet updates, schema changes, or fixes)

The default run **does not** delete anything — it just inserts. Re-running
without `--truncate` will fail with unique-constraint errors on
`breads.bread_number`. Use `--truncate` whenever you want a clean re-import.

```sh
.venv/bin/python scripts/migrate_sheet.py --truncate
```

`--truncate` wipes these tables before re-loading (FK-safe order, children
first):

```
bread_ingredients → breads → bakes → orders → customers
```

It does **not** touch: `purchases` (app is source of truth — see
`--seed-purchases` below), `ingredients`, `flour_compositions`,
`flour_composition_parts`, `recipes`, `recipe_parts`, `additional_costs`,
`bakers`, or `auth.users`. Login accounts and seed data survive.

### `--seed-purchases` (cold reset only)

Off by default. When passed, also imports the sheet's Purchases tab in
addition to the regular load. Use this only when starting from an empty
`purchases` table (e.g. the very first migration or a deliberate cold
reset); routine syncs should leave it off so app-entered ledger rows
survive.

### When to re-run

| Trigger                                                     | Steps                                                                                     |
|-------------------------------------------------------------|-------------------------------------------------------------------------------------------|
| Fresh xlsx export from Google Sheets (new orders, new data) | Replace `sheet/Make & Bake.xlsx` → `--dry-run` → `--truncate`                             |
| Schema migration added to `supabase/migrations/`            | Run the new SQL in Supabase first → `--dry-run` → `--truncate`                            |
| Bug fix in `migrate_sheet.py`                               | `--dry-run` to confirm the fix → `--truncate`                                             |
| New baker added to the sheet                                | Create auth user → insert into `bakers` (see step 3) → `--truncate`                       |
| New recipe / flour composition / ingredient used            | Add to `supabase/seed.sql` AND apply the new rows in Supabase → `--truncate`              |

### Re-exporting the sheet

The live sheet lives in Google Drive. To grab a fresh snapshot:

1. Open the sheet in Google Drive.
2. **File → Download → Microsoft Excel (.xlsx)**.
3. Replace `sheet/Make & Bake.xlsx` with the new file (keep the filename).
4. Commit the new xlsx separately so the diff is easy to review.
5. Run the migration.

> The `xlsx` is a snapshot. Google-only features (FILTER, TEXTJOIN array
> formulas) show up as `__xludf.DUMMYFUNCTION` placeholders. The script reads
> with `data_only=True`, so it sees the cached values, not the formulas —
> this is fine as long as the live sheet was opened recently enough that
> Google flushed the computed values into the export.

### Once the team stops using the sheet

After everyone has moved to the app:

- Mark the Google Sheet read-only in Drive (share settings).
- Add a banner at the top of the sheet pointing to the app URL.
- Stop running this script. The `app` is now authoritative.
- Keep the script in the repo — it's useful for restoring from the xlsx if
  Supabase ever needs a rebuild, and it documents the historical mapping
  between the sheet's columns and the new schema.

---

## Behaviour worth knowing

- **Per-bread baker.** The sheet's *Baker* column varies per bread within
  the same order. The schema reflects that — `baker_id` lives on `breads`,
  not `orders`. An order's "baker" is whichever baker(s) baked the breads
  in it.
- **Babka loaves have no composition.** Bread #162 (and any other Babka) is
  imported with `flour_composition_id = NULL` and no `bread_ingredients`
  rows. That matches the sheet: babkas aren't ingredient-costed.
- **States are lower-cased.** The sheet uses `Ordered` / `Delivered`; the
  DB uses `ordered` / `delivered` to match the state-machine enum.
- **Discount / tips default to 0.** Empty cells become `0`, not `NULL`.
- **`paid` is preserved.** The new app auto-sets `paid = true` when a bread
  transitions to `delivered`, but historical "delivered but unpaid" rows
  keep `paid = false`. We don't rewrite history.
- **Ingredient prices recompute automatically.** The `ingredient_prices`
  view averages `total_price_usd / (weight_g × quantity)` across all
  `purchases.remaining > 0` rows; if every batch is depleted it falls
  back to the most recent purchase's $/g — no migration needed for that
  table.

---

## Troubleshooting

| Symptom                                                            | Likely cause / fix                                                                            |
|--------------------------------------------------------------------|-----------------------------------------------------------------------------------------------|
| `Bakers missing from bakers table: ['<name>']`                     | Create the auth user, insert into `bakers` with that exact name, re-run.                      |
| `duplicate key value violates unique constraint "breads_bread_number_key"` | You forgot `--truncate` on a re-run. Add the flag.                                            |
| `Missing NEXT_PUBLIC_SUPABASE_URL or MALLOOL_PROD_SECRET_KEY`      | `.env.local` is missing the prod secret key, or you ran the script from outside `MalloolApp/`. |
| `xlsx not found at .../sheet/Make & Bake.xlsx`                     | Run from `MalloolApp/` (not the repo root, not from inside `scripts/`).                       |
| Script silently skips a purchase: "unknown ingredient X"           | A new ingredient appeared in `Purchases` that's not in `seed.sql`. Add it, re-seed, re-run.   |
| App shows orders but no ingredients on the detail page             | The `bread_ingredients` step skipped rows. Check the log for "skipped: unknown bread/ingredient". |
| RLS denies an insert                                               | You're using the publishable key instead of the secret key. Check `.env.local`.               |

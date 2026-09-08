#!/usr/bin/env python3
"""One-shot migration: Make & Bake Google Sheet (xlsx export) → Supabase.

Reads ../../sheet/Make & Bake.xlsx and writes everything to the configured
Supabase project in FK-safe order:

  customers   (deduplicated from "Bread Lover" column)
  purchases   (Purchases sheet → purchases table)
  orders      (Orders sheet, grouped by Order ID)
  breads      (Orders sheet, one row per Bread ID, with per-bread baker)
  bread_ingredients  (Composition sheet)

Ingredients, flour compositions, recipes, and additional_costs are assumed
to already exist (see supabase/seed.sql).

Usage (from MalloolApp/):
  python3 -m venv .venv
  .venv/bin/pip install -r scripts/requirements.txt

  .venv/bin/python scripts/migrate_sheet.py --dry-run             # print plan only
  .venv/bin/python scripts/migrate_sheet.py --truncate            # wipe target tables, then load
  .venv/bin/python scripts/migrate_sheet.py                       # load (errors on duplicates)
  .venv/bin/python scripts/migrate_sheet.py --seed-purchases      # also reimport historical purchases from sheet

Purchases are NOT wiped by --truncate and NOT imported by default — as
of P2.10 the app is source of truth for the Purchases ledger. Pass
--seed-purchases only for a one-shot historical reimport (e.g. after a
cold reset).

Required env (loaded from .env.local or process env):
  NEXT_PUBLIC_SUPABASE_URL  — Supabase project URL
  MALLOOL_PROD_SECRET_KEY  — sb_secret_... key for the PRODUCTION project; bypasses RLS.
                              Named for prod deliberately: this script only ever targets
                              production, and the app's own SUPABASE_SECRET_KEY is now
                              per-environment (dev key in .env.development).
"""

from __future__ import annotations

import argparse
import os
import sys
from collections import defaultdict
from datetime import datetime, date
from pathlib import Path
from typing import Any

import openpyxl
from dotenv import load_dotenv
from supabase import Client, create_client
from postgrest.exceptions import APIError


# ── Paths & constants ────────────────────────────────────────────────────────

SCRIPT_DIR = Path(__file__).resolve().parent
APP_DIR    = SCRIPT_DIR.parent                          # MalloolApp/
REPO_ROOT  = APP_DIR.parent                             # Mallool/
XLSX_PATH  = REPO_ROOT / 'sheet' / 'Make & Bake.xlsx'
ENV_PATH   = APP_DIR / '.env.local'

# Tables wiped by --truncate, in delete-safe order (children first).
# Bakes is wiped after breads because breads.bake_id references it; if app-
# created bakes exist they'll be lost in --truncate too (acceptable for a
# full historical reimport).
#
# `purchases` is intentionally NOT in this list: as of P2.10 the app is
# the source of truth for purchases, and `--truncate` must not destroy
# app-entered ledger rows. Historical reimport is still possible via
# --seed-purchases (one-shot, idempotent enough for a cold reset).
TRUNCATE_ORDER = ['bread_ingredients', 'breads', 'bakes', 'orders', 'customers']


# ── Helpers ──────────────────────────────────────────────────────────────────

def log(msg: str) -> None:
    print(msg, flush=True)


def iso(value: Any) -> str | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value.isoformat()
    if isinstance(value, date):
        return value.isoformat()
    return str(value)


def as_int(value: Any) -> int | None:
    if value is None or value == '':
        return None
    return int(value)


def as_float(value: Any, default: float | None = None) -> float | None:
    if value is None or value == '':
        return default
    try:
        return float(value)
    except (TypeError, ValueError):
        return default


# ── Sheet readers ────────────────────────────────────────────────────────────

def load_workbook() -> openpyxl.Workbook:
    if not XLSX_PATH.exists():
        sys.exit(f'xlsx not found at {XLSX_PATH}')
    return openpyxl.load_workbook(XLSX_PATH, data_only=True)


def read_orders_rows(wb: openpyxl.Workbook) -> list[dict]:
    """One row per Bread ID in the Orders sheet."""
    ws = wb['Orders']
    rows = []
    for r in ws.iter_rows(min_row=2, values_only=True):
        order_id, bread_id = r[0], r[1]
        if order_id is None or bread_id is None:
            continue
        rows.append({
            'order_number':      int(order_id),
            'bread_number':      int(bread_id),
            'baker_name':        r[2],
            'customer_name':     r[3],
            'type':              r[4],
            'flour_comp_name':   r[5],
            'recipe_name':       r[6],
            'state':             (r[8] or 'Ordered').lower(),
            'ordered_at':        iso(r[9]),
            'kneaded_at':        iso(r[10]),
            'baked_at':          iso(r[11]),
            'delivered_at':      iso(r[12]),
            'note':              r[13],
            'price':             as_float(r[15]),
            'discount':          as_float(r[16], 0.0),
            'tips':              as_float(r[17], 0.0),
            'paid':              bool(r[19]) if r[19] is not None else False,
        })
    return rows


def read_composition_rows(wb: openpyxl.Workbook) -> list[dict]:
    """One row per ingredient line in the Composition sheet."""
    ws = wb['Composition']
    rows = []
    for r in ws.iter_rows(min_row=2, values_only=True):
        bread_id, ing_name, grams, cost = r[0], r[1], r[2], r[3]
        if bread_id is None or ing_name is None:
            continue
        rows.append({
            'bread_number':   int(bread_id),
            'ingredient_name': ing_name,
            'grams':          as_float(grams, 0.0),
            'cost_usd':       as_float(cost, 0.0),
        })
    return rows


def read_purchase_rows(wb: openpyxl.Workbook) -> list[dict]:
    ws = wb['Purchases']
    rows = []
    for r in ws.iter_rows(min_row=2, values_only=True):
        state, batch_no = r[0], r[1]
        if batch_no is None:
            continue
        rows.append({
            'batch_no':       int(batch_no),
            'purchased_at':   iso(r[2]),
            'item_name':      r[3],
            'brand':          r[4],
            'store':          r[5],
            'weight_g':       as_float(r[6], 0.0),
            'quantity':       int(r[7] or 1),
            'remaining':      int(r[8] or 0),
            'lbp_unit_price': as_float(r[9]),
            'usd_lbp_rate':   as_float(r[10]),
            'total_price_usd': as_float(r[11], 0.0),
            'in_progress':    state == 'In Progress',
        })
    return rows


# ── Supabase lookups ─────────────────────────────────────────────────────────

def build_name_index(sb: Client, table: str, name_col: str = 'name') -> dict[str, str]:
    res = sb.table(table).select(f'id, {name_col}').execute()
    return { row[name_col]: row['id'] for row in res.data }


# ── Migration steps ──────────────────────────────────────────────────────────

def step_truncate(sb: Client, dry: bool) -> None:
    log('\n── Truncate (in FK-safe order) ──')
    for table in TRUNCATE_ORDER:
        if dry:
            log(f'  would wipe {table}')
            continue
        # PostgREST has no truncate; delete with a non-matching filter to wipe all.
        sb.table(table).delete().neq('id' if table != 'bread_ingredients' else 'bread_id',
                                     '00000000-0000-0000-0000-000000000000').execute()
        log(f'  wiped {table}')


def step_customers(sb: Client, orders_rows: list[dict], dry: bool) -> dict[str, str]:
    log('\n── Customers ──')
    names = sorted({ r['customer_name'] for r in orders_rows if r['customer_name'] })
    log(f'  {len(names)} distinct')
    if dry:
        for n in names: log(f'    + {n}')
        return {}
    payload = [{ 'name': n } for n in names]
    res = sb.table('customers').insert(payload).execute()
    return { row['name']: row['id'] for row in res.data }


def step_purchases(sb: Client, purchase_rows: list[dict],
                   ingredient_by_name: dict[str, str], dry: bool) -> None:
    log('\n── Purchases ──')
    log(f'  {len(purchase_rows)} rows')
    payload = []
    for r in purchase_rows:
        ing_id = ingredient_by_name.get(r['item_name'])
        if not ing_id:
            log(f'  ⚠ skip purchase batch {r["batch_no"]}: unknown ingredient {r["item_name"]!r}')
            continue
        if not r['purchased_at']:
            log(f'  ⚠ skip purchase batch {r["batch_no"]}: missing Date for {r["item_name"]!r}')
            continue
        payload.append({
            'batch_no':            r['batch_no'],
            'purchased_at':        r['purchased_at'],
            'ingredient_id':       ing_id,
            'brand':               r['brand'],
            'store':               r['store'],
            'weight_g':            r['weight_g'],
            'quantity':            r['quantity'],
            'remaining':           r['remaining'] if not r['in_progress'] else r['remaining'],
            'lbp_unit_price':      r['lbp_unit_price'],
            'usd_lbp_rate':        r['usd_lbp_rate'],
            'total_price_usd':     r['total_price_usd'],
        })
    if dry:
        log(f'  would insert {len(payload)} purchases')
        return
    sb.table('purchases').insert(payload).execute()
    log(f'  inserted {len(payload)} purchases')


def step_orders_and_breads(sb: Client, orders_rows: list[dict],
                           customer_by_name: dict[str, str],
                           baker_by_name: dict[str, str],
                           flour_by_name: dict[str, str],
                           recipe_by_name: dict[str, str],
                           dry: bool) -> dict[int, str]:
    """Returns map of bread_number → bread_id (for use by bread_ingredients step)."""
    log('\n── Orders + Breads ──')

    # Group rows by order_number. Take order-level fields from the earliest row.
    by_order: dict[int, list[dict]] = defaultdict(list)
    for r in orders_rows:
        by_order[r['order_number']].append(r)

    order_payload = []
    for order_num, rows in sorted(by_order.items()):
        rows_sorted = sorted(rows, key=lambda x: x['ordered_at'] or '')
        first = rows_sorted[0]
        # Order-level fulfillment derived from sheet's per-bread fields (P2.11).
        # The sheet still reports the legacy item-level 'delivered' state +
        # `paid` flag; we collapse them into order-level columns here.
        all_delivered = all(r['state'] == 'delivered' for r in rows)
        all_paid      = len(rows) > 0 and all(r['paid'] for r in rows)
        latest_handoff = max(
            (r['delivered_at'] for r in rows if r['delivered_at']),
            default=None,
        )
        order_payload.append({
            'order_number': order_num,
            'customer_id':  customer_by_name.get(first['customer_name']),
            'ordered_at':   first['ordered_at'] or datetime.utcnow().isoformat(),
            'note':         first['note'],
            'delivered_at': latest_handoff if all_delivered else None,
            'paid':         all_paid,
            'paid_at':      latest_handoff if all_paid else None,
        })

    log(f'  {len(order_payload)} orders, {len(orders_rows)} breads')
    if dry:
        log('  would insert orders and breads')
        return {}

    order_res = sb.table('orders').insert(order_payload).execute()
    order_id_by_number = { row['order_number']: row['id'] for row in order_res.data }

    bread_payload = []
    for r in orders_rows:
        order_id = order_id_by_number[r['order_number']]
        # P2.11 Phase 3 narrowed BreadState — the sheet's 'delivered' rows
        # collapse to 'baked' on the item; delivery is captured at the
        # order level (orders.delivered_at, set above). The bread's own
        # delivered_at column stays as a historical breadcrumb.
        item_state = 'baked' if r['state'] == 'delivered' else r['state']
        bread_payload.append({
            'bread_number':         r['bread_number'],
            'order_id':             order_id,
            'baker_id':             baker_by_name.get(r['baker_name']),
            'type':                 r['type'] or 'Loaf',
            'flour_composition_id': flour_by_name.get(r['flour_comp_name']) if r['flour_comp_name'] else None,
            'recipe_id':            recipe_by_name.get(r['recipe_name']) if r['recipe_name'] else None,
            'state':                item_state,
            'ordered_at':           r['ordered_at'],
            'kneaded_at':           r['kneaded_at'],
            'baked_at':             r['baked_at'],
            'delivered_at':         r['delivered_at'],
            'price':                r['price'],
            'discount':             r['discount'] or 0,
            'tips':                 r['tips'] or 0,
        })

    # Chunk to keep request size sane.
    bread_id_by_number: dict[int, str] = {}
    for i in range(0, len(bread_payload), 100):
        chunk = bread_payload[i:i+100]
        try:
            res = sb.table('breads').insert(chunk).execute()
        except APIError as e:
            log(f'  ✗ breads insert failed at chunk {i}: {e.message}')
            log(f'    details: {e.details}')
            log(f'    hint:    {e.hint}')
            log(f'    sample row: {chunk[0]}')
            raise
        for row in res.data:
            bread_id_by_number[row['bread_number']] = row['id']
    log(f'  inserted {len(order_payload)} orders + {len(bread_id_by_number)} breads')
    return bread_id_by_number


def step_bread_ingredients(sb: Client, comp_rows: list[dict],
                           bread_id_by_number: dict[int, str],
                           ingredient_by_name: dict[str, str],
                           dry: bool) -> None:
    log('\n── Bread ingredients ──')
    payload = []
    skipped = 0
    for r in comp_rows:
        bread_id = bread_id_by_number.get(r['bread_number'])
        ing_id   = ingredient_by_name.get(r['ingredient_name'])
        if not bread_id or not ing_id:
            skipped += 1
            continue
        payload.append({
            'bread_id':      bread_id,
            'ingredient_id': ing_id,
            'grams':         r['grams'],
            'cost_usd':      r['cost_usd'],
        })

    log(f'  {len(payload)} rows ({skipped} skipped: unknown bread/ingredient)')
    if dry:
        log('  would insert bread_ingredients')
        return
    for i in range(0, len(payload), 200):
        sb.table('bread_ingredients').insert(payload[i:i+200]).execute()
    log(f'  inserted {len(payload)} bread_ingredients')


def step_bakes(sb: Client, orders_rows: list[dict],
               bread_id_by_number: dict[int, str], dry: bool) -> None:
    """Reconstruct historical bake sessions by grouping baked breads by date.

    Every row with `Bake Date` set was part of some bake session. We bucket
    those rows by the date (day-truncated), create one `bakes` row per bucket,
    and link the matching breads via `bake_id`.

    For each bake:
      - `planned_bake_at`  = the bake day
      - `planned_knead_at` = most common knead day in the group (or null)
      - `planned_delivery_at` = most common delivery day in the group (or null)
      - `status` = 'done' if every bread is delivered, else 'in_progress'
      - `note` = 'Migrated from sheet'

    Bake numbers are assigned in chronological order starting from the
    current max + 1, so app-created bakes (if any survived --truncate) keep
    their numbers and historical ones append.
    """
    log('\n── Bakes (historical) ──')

    baked = [r for r in orders_rows if r.get('baked_at')]
    groups: dict[str, list[dict]] = {}
    for r in baked:
        day = r['baked_at'][:10]
        groups.setdefault(day, []).append(r)
    sorted_days = sorted(groups.keys())
    log(f'  {len(sorted_days)} distinct bake days, {len(baked)} baked breads')

    if dry:
        for day in sorted_days[:5]:
            log(f'    + {day}: {len(groups[day])} breads')
        if len(sorted_days) > 5:
            log(f'    + … and {len(sorted_days) - 5} more days')
        return

    if not sorted_days:
        log('  nothing to do.')
        return

    max_row = sb.table('bakes').select('bake_number').order(
        'bake_number', desc=True).limit(1).execute()
    next_bake_number = (max_row.data[0]['bake_number'] if max_row.data else 0) + 1

    bake_payload = []
    pending_links: list[tuple[int, list[int]]] = []  # (bake_number, [bread_numbers])
    for day in sorted_days:
        rows = groups[day]
        knead_days    = [r['kneaded_at'][:10]   for r in rows if r.get('kneaded_at')]
        delivery_days = [r['delivered_at'][:10] for r in rows if r.get('delivered_at')]
        knead_day     = max(set(knead_days),    key=knead_days.count)    if knead_days    else None
        delivery_day  = max(set(delivery_days), key=delivery_days.count) if delivery_days else None

        all_delivered = all(r['state'] == 'delivered' for r in rows)
        status = 'done' if all_delivered else 'in_progress'

        bake_payload.append({
            'bake_number':         next_bake_number,
            'status':              status,
            'planned_bake_at':     day,
            'planned_knead_at':    knead_day,
            'planned_delivery_at': delivery_day,
            'note':                'Migrated from sheet',
        })
        pending_links.append((next_bake_number, [r['bread_number'] for r in rows]))
        next_bake_number += 1

    try:
        inserted = sb.table('bakes').insert(bake_payload).execute()
    except APIError as e:
        log(f'  ✗ bakes insert failed: {e.message}')
        log(f'    details: {e.details}')
        log(f'    hint:    {e.hint}')
        raise
    bake_id_by_number = {row['bake_number']: row['id'] for row in inserted.data}
    log(f'  inserted {len(inserted.data)} bakes')

    # Link breads to their bake.
    total_linked = 0
    for bake_number, bread_numbers in pending_links:
        bake_id = bake_id_by_number.get(bake_number)
        bread_ids = [bread_id_by_number[bn] for bn in bread_numbers if bn in bread_id_by_number]
        if not bake_id or not bread_ids:
            continue
        sb.table('breads').update({'bake_id': bake_id}).in_('id', bread_ids).execute()
        total_linked += len(bread_ids)
    log(f'  linked {total_linked} breads to their bakes')


# ── Entry point ──────────────────────────────────────────────────────────────

def main() -> int:
    parser = argparse.ArgumentParser(description='Migrate Make & Bake xlsx to Supabase.')
    parser.add_argument('--dry-run', action='store_true', help='print what would happen; touch nothing')
    parser.add_argument('--truncate', action='store_true', help='wipe target tables before loading (no longer includes purchases)')
    parser.add_argument('--seed-purchases', action='store_true',
                        help='also import the sheet Purchases tab (off by default — the app is source of truth post P2.10)')
    args = parser.parse_args()

    # Precedence: an EXPLICIT shell export wins (deliberate dev-target runs), then
    # .env.production (the canonical prod URL), then a stale .env.local value.
    shell_url = os.environ.get('NEXT_PUBLIC_SUPABASE_URL')
    load_dotenv(ENV_PATH)
    load_dotenv(APP_DIR / '.env.production', override=True)
    if shell_url:
        os.environ['NEXT_PUBLIC_SUPABASE_URL'] = shell_url
    url = os.getenv('NEXT_PUBLIC_SUPABASE_URL')
    key = os.getenv('MALLOOL_PROD_SECRET_KEY')
    if not url or not key:
        sys.exit('Missing NEXT_PUBLIC_SUPABASE_URL or MALLOOL_PROD_SECRET_KEY in .env.local or env.')

    sb: Client = create_client(url, key)
    log(f'Connected to {url}')
    log(f'Reading {XLSX_PATH}')

    wb            = load_workbook()
    orders_rows   = read_orders_rows(wb)
    comp_rows     = read_composition_rows(wb)
    purchase_rows = read_purchase_rows(wb)
    log(f'Loaded: {len(orders_rows)} bread rows, {len(comp_rows)} composition rows, '
        f'{len(purchase_rows)} purchases')

    # Lookups (these must already be seeded).
    ingredient_by_name = build_name_index(sb, 'ingredients')
    flour_by_name      = build_name_index(sb, 'flour_compositions')
    recipe_by_name     = build_name_index(sb, 'recipes')
    baker_by_name      = build_name_index(sb, 'bakers')
    log(f'Seeded lookups: {len(ingredient_by_name)} ingredients, '
        f'{len(flour_by_name)} flour compositions, {len(recipe_by_name)} recipes, '
        f'{len(baker_by_name)} bakers')

    # Sanity check: every baker referenced in orders must exist.
    missing_bakers = { r['baker_name'] for r in orders_rows
                       if r['baker_name'] and r['baker_name'] not in baker_by_name }
    if missing_bakers:
        sys.exit(f'Bakers missing from bakers table: {sorted(missing_bakers)}. '
                 f'Insert them (linked to auth.users IDs) before re-running.')

    if args.truncate:
        step_truncate(sb, args.dry_run)

    customer_by_name = step_customers(sb, orders_rows, args.dry_run)
    if args.seed_purchases:
        step_purchases(sb, purchase_rows, ingredient_by_name, args.dry_run)
    else:
        log('\n── Purchases ──')
        log('  skipped (app is source of truth — pass --seed-purchases to reimport from sheet)')
    bread_id_by_number = step_orders_and_breads(
        sb, orders_rows, customer_by_name, baker_by_name,
        flour_by_name, recipe_by_name, args.dry_run,
    )
    step_bread_ingredients(sb, comp_rows, bread_id_by_number, ingredient_by_name, args.dry_run)
    step_bakes(sb, orders_rows, bread_id_by_number, args.dry_run)

    log('\n✓ Done.' if not args.dry_run else '\n✓ Dry run complete — nothing written.')
    return 0


if __name__ == '__main__':
    sys.exit(main())

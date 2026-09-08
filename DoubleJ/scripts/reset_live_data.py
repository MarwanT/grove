#!/usr/bin/env python3
"""Destructive reset: wipe live operational data from the Mallool DB.

Removes:
  * every row in `orders` (which cascades to `breads`, and from there to
    `bread_ingredients`, `bread_workers`, `bread_overheads`)
  * every row in `bakes`
  * every row in `purchases` where `remaining = 0` (depleted batches only)

Keeps:
  * customers, ingredients, flour_compositions (+ parts), recipes (+ parts),
    additional_costs, bakers, bread_type_defaults, customer_subscriptions
  * purchases with stock remaining (`remaining > 0`)

Usage (from MalloolApp/):
  python3 -m venv .venv
  .venv/bin/pip install -r scripts/requirements.txt

  .venv/bin/python scripts/reset_live_data.py            # dry-run: print plan
  .venv/bin/python scripts/reset_live_data.py --yes      # actually delete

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
from pathlib import Path

from dotenv import load_dotenv
from supabase import Client, create_client


SCRIPT_DIR = Path(__file__).resolve().parent
APP_DIR    = SCRIPT_DIR.parent
ENV_PATH   = APP_DIR / '.env.local'

# supabase-py refuses an unfiltered delete; "created_at later than epoch"
# is tautologically true for every real row and reads more clearly than
# the dummy-UUID neq workaround.
EPOCH_ISO = '1970-01-01T00:00:00Z'


def log(msg: str) -> None:
    print(msg, flush=True)


def count(sb: Client, table: str, **filters) -> int:
    # eslint-style head=True trick: ask for the count without payload.
    q = sb.table(table).select('*', count='exact', head=True)
    for col, val in filters.items():
        # Strip a trailing operator suffix (e.g. remaining__eq → ('remaining', 'eq')).
        if '__' in col:
            col_name, op = col.split('__', 1)
        else:
            col_name, op = col, 'eq'
        q = getattr(q, op)(col_name, val)
    res = q.execute()
    return res.count or 0


def snapshot(sb: Client) -> dict[str, int]:
    return {
        'orders':                count(sb, 'orders'),
        'breads':                count(sb, 'breads'),
        'bread_ingredients':     count(sb, 'bread_ingredients'),
        'bread_workers':         count(sb, 'bread_workers'),
        'bread_overheads':       count(sb, 'bread_overheads'),
        'bakes':                 count(sb, 'bakes'),
        'purchases (depleted)':  count(sb, 'purchases', remaining__eq=0),
        'purchases (in stock)':  count(sb, 'purchases', remaining__gt=0),
    }


def print_snapshot(label: str, snap: dict[str, int]) -> None:
    log(f'\n{label}:')
    for k, v in snap.items():
        log(f'  {k:24s} {v:>6d}')


def delete_all(sb: Client, table: str) -> None:
    sb.table(table).delete().gte('created_at', EPOCH_ISO).execute()


def main() -> int:
    parser = argparse.ArgumentParser(
        description='Wipe orders, bakes, and depleted purchases from Mallool DB.',
    )
    parser.add_argument(
        '--yes', action='store_true',
        help='actually delete (default is dry-run / report only)',
    )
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

    before = snapshot(sb)
    print_snapshot('BEFORE', before)

    log('')
    log('Plan:')
    log(f"  delete {before['orders']:>6d} orders  (cascade → breads, bread_ingredients, bread_workers, bread_overheads)")
    log(f"  delete {before['bakes']:>6d} bakes")
    log(f"  delete {before['purchases (depleted)']:>6d} depleted purchases (remaining = 0)")
    log(f"  keep   {before['purchases (in stock)']:>6d} in-stock purchases  (remaining > 0)")
    log( "  keep   customers, ingredients, recipes, flour compositions, additional_costs, bakers, subscriptions")

    if not args.yes:
        log('\nDry-run. Re-run with --yes to actually delete.')
        return 0

    # Confirm at the terminal — --yes alone isn't enough for a wipe.
    confirm = input('\nType "RESET" to proceed: ').strip()
    if confirm != 'RESET':
        log('Aborted.')
        return 1

    # Order matters: orders first (so the cascade clears breads + snapshot
    # tables), then bakes (now unreferenced), then depleted purchases.
    log('\nDeleting orders (cascades to breads, bread_ingredients, bread_workers, bread_overheads)…')
    delete_all(sb, 'orders')

    log('Deleting bakes…')
    delete_all(sb, 'bakes')

    log('Deleting depleted purchases (remaining = 0)…')
    sb.table('purchases').delete().eq('remaining', 0).execute()

    after = snapshot(sb)
    print_snapshot('AFTER', after)
    log('\nDone.')
    return 0


if __name__ == '__main__':
    sys.exit(main())

#!/bin/bash
# Refresh the DEV database with a copy of PRODUCTION business data (public schema
# only). Dev auth logins are preserved. HARD-guarded so it can never write to prod.
#
# Reads two connection strings from ~/.mallool/backup.env:
#   MALLOOL_DB_URL       -> production   (source; only read here)
#   MALLOOL_DEV_DB_URL   -> dev project  (target; its public data is wiped + reloaded)
#
# Usage: npm run refresh-dev
set -uo pipefail

ENV_FILE="${MALLOOL_BACKUP_ENV:-$HOME/.mallool/backup.env}"
PG_DUMP="${MALLOOL_PG_DUMP:-/opt/homebrew/opt/postgresql@17/bin/pg_dump}"
PSQL="${MALLOOL_PSQL:-/opt/homebrew/opt/postgresql@17/bin/psql}"
PROD_REF="edtgarvbdjxdpielnnhz"     # production — never a write target
DEV_REF="mptyxtsropymeduogefl"      # the only allowed write target

die()  { printf '\033[31m✗ %s\033[0m\n' "$*" >&2; exit 1; }
info() { printf '\033[36m• %s\033[0m\n' "$*"; }
ok()   { printf '\033[32m✓ %s\033[0m\n' "$*"; }

[ -f "$ENV_FILE" ] || die "env file $ENV_FILE not found."
set -a; . "$ENV_FILE"; set +a
PROD_URL="${MALLOOL_DB_URL:-}"
DEV_URL="${MALLOOL_DEV_DB_URL:-}"
[ -n "$PROD_URL" ] || die "MALLOOL_DB_URL (prod) not set in $ENV_FILE."
[ -n "$DEV_URL" ]  || die "MALLOOL_DEV_DB_URL (dev) not set in $ENV_FILE (add the dev Session pooler string)."
[ -x "$PG_DUMP" ]  || die "pg_dump not found at $PG_DUMP (brew install postgresql@17)."
[ -x "$PSQL" ]     || die "psql not found at $PSQL."

# ── Safety guards: source is prod, target is dev, and they differ ──────────────
case "$PROD_URL" in *"$PROD_REF"*) : ;; *) die "MALLOOL_DB_URL doesn't look like prod ($PROD_REF).";; esac
case "$DEV_URL"  in *"$PROD_REF"*) die "REFUSING: MALLOOL_DEV_DB_URL points at PRODUCTION ($PROD_REF).";; esac
case "$DEV_URL"  in *"$DEV_REF"*)  : ;; *) die "REFUSING: MALLOOL_DEV_DB_URL doesn't look like the dev project ($DEV_REF).";; esac
[ "$PROD_URL" != "$DEV_URL" ] || die "REFUSING: prod and dev URLs are identical."

# Split "scheme://user:pass@host/db" -> password-less CONN + PASS (keeps pw out of argv).
. "$(cd "$(dirname "$0")" && pwd)/pgurl.sh" || die "missing scripts/pgurl.sh"
split_pgurl "$PROD_URL"; PROD_CONN="$PGURL_CONN"; PROD_PASS="$PGURL_PASS"
split_pgurl "$DEV_URL";  DEV_CONN="$PGURL_CONN"; DEV_PASS="$PGURL_PASS"

printf '\n\033[1mThis WIPES all public-schema (business) data in the DEV project (%s)\n' "$DEV_REF"
printf 'and replaces it with a copy from PRODUCTION. Dev auth logins are kept.\033[0m\n'
printf 'Type exactly "refresh dev" to proceed: '; read -r ans
[ "$ans" = "refresh dev" ] || die "aborted."

TMP="$(mktemp -t mallool_refresh.XXXXXX)"; trap 'rm -f "$TMP"' EXIT

# Build one transactional script: disable FK/trigger enforcement, truncate every
# public table, then load prod's data. --single-transaction => all-or-nothing.
info "dumping prod public data…"
{
  echo "set session_replication_role = replica;"
  echo "do \$\$ declare r record; begin"
  echo "  for r in select tablename from pg_tables where schemaname='public' loop"
  echo "    execute format('truncate table public.%I cascade', r.tablename);"
  echo "  end loop; end \$\$;"
} > "$TMP"
# \restrict/\unrestrict directives are left intact — psql (the loader below) understands
# them; commenting them line-wise can corrupt multi-line string values.
PGPASSWORD="$PROD_PASS" "$PG_DUMP" "$PROD_CONN" --data-only --schema=public \
    --quote-all-identifiers --column-inserts --rows-per-insert=100000 >> "$TMP" \
  || die "prod dump failed."
[ -s "$TMP" ] || die "prod dump is empty."

info "loading into dev (single transaction)…"
PGPASSWORD="$DEV_PASS" "$PSQL" "$DEV_CONN" -v ON_ERROR_STOP=1 --single-transaction -f "$TMP" \
  || die "load into dev failed — dev left unchanged (transaction rolled back)."

ok "dev refreshed from prod business data; dev logins unchanged."
printf '  Note: rows referencing prod user ids (e.g. orders.taken_by) may not resolve against dev auth.users.\n'

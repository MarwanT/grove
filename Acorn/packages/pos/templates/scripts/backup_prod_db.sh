#!/bin/bash
# __APP_NAME__ production DB backup — native pg_dump, no Docker. (Acorn POS template:
# rendered by `npx acorn-pos render`; re-render rather than edit.)
# Whole-DB logical dump (schema + data incl. auth/storage data), gzip-compressed.
# Scheduled every day at 04:00 by ~/Library/LaunchAgents/com.__SLUG__.dbbackup.plist.
#
# Exit non-zero on any dump failure so failures are visible in the log.
set -uo pipefail

# ── Config (override via env if desired) ──────────────────────────────────────
DEST_DIR="${__ENV_PREFIX___BACKUP_DIR:-$HOME/Documents/WorkDocs/Clients/__APP_NAME__/db-backups}"
ENV_FILE="${__ENV_PREFIX___BACKUP_ENV:-$HOME/.config/__SLUG__/backup.env}"
LOG_FILE="${__ENV_PREFIX___BACKUP_LOG:-$HOME/Library/Logs/__SLUG__-backup.log}"
RETENTION_DAYS="${__ENV_PREFIX___BACKUP_RETENTION_DAYS:-60}"
PG_DUMP="${__ENV_PREFIX___PG_DUMP:-/opt/homebrew/opt/postgresql@17/bin/pg_dump}"
# ──────────────────────────────────────────────────────────────────────────────

mkdir -p "$(dirname "$LOG_FILE")"
log()  { printf '%s %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*" | tee -a "$LOG_FILE"; }
fail() { log "ERROR: $*"; exit 1; }

[ -f "$ENV_FILE" ] || fail "env file not found: $ENV_FILE (copy scripts/backup.env.example)"
# shellcheck disable=SC1090
set -a; . "$ENV_FILE"; set +a
[ -n "${__ENV_PREFIX___DB_URL:-}" ] || fail "__ENV_PREFIX___DB_URL not set in $ENV_FILE"

# Keep the DB password out of the process list (`ps` shows argv to local users): move it
# into PGPASSWORD and pass a password-less URL to pg_dump. (Shared with refresh-dev.sh.)
. "$(cd "$(dirname "$0")" && pwd)/pgurl.sh" || fail "missing scripts/pgurl.sh"
split_pgurl "$__ENV_PREFIX___DB_URL"
CONN="$PGURL_CONN"; export PGPASSWORD="$PGURL_PASS"
[ -x "$PG_DUMP" ] || fail "pg_dump missing/not executable at $PG_DUMP (brew install postgresql@17)"
mkdir -p "$DEST_DIR" || fail "cannot create dest dir $DEST_DIR (Full Disk Access?)"

# Exclude-lists mirror `supabase db dump` (captured from its --dry-run on this project),
# so a non-superuser pg_dump won't choke on platform-managed / extension objects.
# Schema pass omits managed-schema DDL; data pass keeps auth + storage DATA.
SCHEMA_EXCLUDES=(information_schema 'pg_*' _analytics _realtime _supavisor auth etl \
  extensions pgbouncer realtime storage supabase_functions supabase_migrations cron \
  dbdev graphql graphql_public net pgmq pgsodium pgsodium_masks pgtle repack tiger \
  tiger_data 'timescaledb_*' '_timescaledb_*' topology vault)
DATA_EXCLUDES=(information_schema 'pg_*' graphql graphql_public pgsodium pgsodium_masks \
  pgtle repack tiger tiger_data 'timescaledb_*' '_timescaledb_*' topology vault etl \
  extensions pgbouncer realtime supabase_migrations _analytics _realtime _supavisor)
schema_flags=(); for s in "${SCHEMA_EXCLUDES[@]}"; do schema_flags+=(--exclude-schema="$s"); done
data_flags=();   for s in "${DATA_EXCLUDES[@]}";   do data_flags+=(--exclude-schema="$s"); done

TS="$(date '+%Y%m%d_%H%M%S')"
OUT="$DEST_DIR/__SLUG___prod_${TS}.sql.gz"
TMP_SQL="$(mktemp -t __SLUG___dump.XXXXXX)"
trap 'rm -f "$TMP_SQL"' EXIT
log "Starting backup → $OUT"

# ── Schema (structure of public + your objects) ──
# NB: pg_dump 17.6+ emits \restrict/\unrestrict psql directives; psql 17 (our restore
# tool) understands them natively, so they are left INTACT — a sed that comments them
# out line-wise can corrupt multi-line string values that happen to start a line with
# the same text.
"$PG_DUMP" "$CONN" --schema-only --quote-all-identifiers "${schema_flags[@]}" \
  | sed -E \
      -e 's/^CREATE SCHEMA "/CREATE SCHEMA IF NOT EXISTS "/' \
      -e 's/^CREATE TABLE "/CREATE TABLE IF NOT EXISTS "/' \
      -e 's/^CREATE SEQUENCE "/CREATE SEQUENCE IF NOT EXISTS "/' \
      -e 's/^CREATE VIEW "/CREATE OR REPLACE VIEW "/' \
      -e 's/^CREATE FUNCTION "/CREATE OR REPLACE FUNCTION "/' \
      -e 's/^CREATE TRIGGER "/CREATE OR REPLACE TRIGGER "/' \
  > "$TMP_SQL"
[ "${PIPESTATUS[0]}" -eq 0 ] || fail "schema dump failed"

# ── Data (whole DB incl. auth + storage data; skip platform migration tables) ──
printf '\nSET session_replication_role = replica;\n\n' >> "$TMP_SQL"
"$PG_DUMP" "$CONN" --data-only --quote-all-identifiers --schema='*' \
    "${data_flags[@]}" \
    --exclude-table='auth.schema_migrations' \
    --exclude-table='storage.migrations' \
    --exclude-table='supabase_functions.migrations' \
    --column-inserts --rows-per-insert=100000 >> "$TMP_SQL" \
  || fail "data dump failed"

[ -s "$TMP_SQL" ] || fail "dump is empty"
gzip -9 -c "$TMP_SQL" > "$OUT" || fail "gzip failed"
SIZE="$(du -h "$OUT" | cut -f1)"
log "SUCCESS: $OUT ($SIZE)"

# Retention prune — only after a successful backup (we're here, so the dump is good).
# Check find's exit status: under a TCC-restricted context (launchd without Full Disk
# Access enumerating ~/Documents) the traversal fails, and we must NOT claim success.
if prune_out="$(find "$DEST_DIR" -type f -name '__SLUG___prod_*.sql.gz' -mtime +"$RETENTION_DAYS" -print -delete 2>&1)"; then
  [ -n "$prune_out" ] && printf '%s\n' "$prune_out" >> "$LOG_FILE"
  log "Pruned dumps older than ${RETENTION_DAYS} days."
else
  log "WARNING: prune failed — old dumps NOT removed (grant Full Disk Access to /bin/bash, or relocate __ENV_PREFIX___BACKUP_DIR off ~/Documents). ${prune_out}"
fi

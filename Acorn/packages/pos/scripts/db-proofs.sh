#!/usr/bin/env bash
# The executable pin for the SQL baseline (Stage 1 plan §13). Needs Docker only.
#
# Runs the same Supabase Postgres image a hosted project runs (roles anon /
# authenticated / service_role, the auth schema, Supabase's default grants), then:
#   1. every supabase/migrations/*.sql in order, from EMPTY
#   2. every file again                                  — idempotency
#   3. every supabase/proofs/NN_*.sql, each wrapped in begin … rollback with
#      supabase/proofs/_fixtures.sql prepended            — the assertions
#
# Not part of `npm test` (Docker). Run before every commit that touches SQL and record
# the result in the commit message. KEEP_DB=1 leaves the container up for a manual poke
# (psql "$DB_URL"); ACORN_PG_IMAGE overrides the image.
set -euo pipefail
cd "$(dirname "$0")/.."

IMAGE=${ACORN_PG_IMAGE:-public.ecr.aws/supabase/postgres:17.6.1.121}
NAME=acorn-pos-proofs
PORT=${ACORN_PG_PORT:-54422}
DB_URL="postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres"

docker rm -f "$NAME" >/dev/null 2>&1 || true
docker run -d --name "$NAME" -e POSTGRES_PASSWORD=postgres -p "${PORT}:5432" "$IMAGE" >/dev/null
trap '[ "${KEEP_DB:-0}" = 1 ] && echo "kept: psql $DB_URL" || docker rm -f "$NAME" >/dev/null' EXIT
for _ in $(seq 1 60); do
  docker exec "$NAME" pg_isready -U postgres -h localhost >/dev/null 2>&1 && break
  sleep 1
done
psql "$DB_URL" -v ON_ERROR_STOP=1 -qAtc 'select 1' >/dev/null

echo "== baseline from empty"
for f in supabase/migrations/*.sql; do psql "$DB_URL" -v ON_ERROR_STOP=1 -q -f "$f"; done
echo "== idempotency: every baseline file again"
for f in supabase/migrations/*.sql; do psql "$DB_URL" -v ON_ERROR_STOP=1 -q -f "$f"; done

fail=0
for p in supabase/proofs/[0-9]*.sql; do
  printf '== %s ... ' "$(basename "$p")"
  if out=$( { echo 'begin;'; cat supabase/proofs/_fixtures.sql "$p"; echo 'rollback;'; } \
            | psql "$DB_URL" -v ON_ERROR_STOP=1 -q 2>&1 ); then
    echo ok
  else
    echo FAIL; echo "$out" | tail -12; fail=1
  fi
done
exit $fail

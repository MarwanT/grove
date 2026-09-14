#!/usr/bin/env bash
# Create (or reset) an account on the LOCAL Supabase stack and optionally make it an owner.
# Dev only: it reads the local stack's service key from `supabase status` and refuses to run
# against anything else. Production accounts are invited from the Supabase dashboard.
#
#   scripts/local-user.sh owner@doublej.test secret123 owner
#   scripts/local-user.sh cashier@doublej.test secret123
set -euo pipefail
cd "$(dirname "$0")/.."
EMAIL="${1:?email}"; PASSWORD="${2:?password}"; ROLE="${3:-cashier}"
case "$ROLE" in owner|cashier) ;; *) echo "role must be owner or cashier" >&2; exit 1;; esac

eval "$(supabase status -o env 2>/dev/null | grep -E '^(API_URL|SERVICE_ROLE_KEY|DB_URL)=')"
case "${API_URL:-}" in http://127.0.0.1:*|http://localhost:*) ;; *) echo "refusing: API_URL is not the local stack (${API_URL:-unset})" >&2; exit 1;; esac

# Idempotent: delete an existing account with this email first (dev data only).
existing=$(curl -sS "$API_URL/auth/v1/admin/users?per_page=1000" -H "apikey: $SERVICE_ROLE_KEY" -H "Authorization: Bearer $SERVICE_ROLE_KEY" \
  | python3 -c "import sys,json; us=json.load(sys.stdin).get('users',[]); print(next((u['id'] for u in us if u.get('email')=='$EMAIL'),''))")
if [ -n "$existing" ]; then
  curl -sS -X DELETE "$API_URL/auth/v1/admin/users/$existing" -H "apikey: $SERVICE_ROLE_KEY" -H "Authorization: Bearer $SERVICE_ROLE_KEY" >/dev/null
fi
id=$(curl -sS -X POST "$API_URL/auth/v1/admin/users" -H "apikey: $SERVICE_ROLE_KEY" -H "Authorization: Bearer $SERVICE_ROLE_KEY" \
  -H 'Content-Type: application/json' -d "{\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\",\"email_confirm\":true}" \
  | python3 -c "import sys,json; d=json.load(sys.stdin); print(d.get('id') or sys.exit('create failed: '+json.dumps(d)))")
# The bootstrap trigger created the profile row (role cashier); promote if asked.
psql "$DB_URL" -v ON_ERROR_STOP=1 -qAtc "update profiles set role = '$ROLE' where id = '$id'; select 'profile: ' || role from profiles where id = '$id'"
echo "$EMAIL → $ROLE ($id)"

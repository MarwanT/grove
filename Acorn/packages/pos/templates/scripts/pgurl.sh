# Shared helper for the backup + refresh scripts: split a Postgres URL into a
# password-less connection string + the password, so the password never appears in the
# process argv (visible via `ps`). A password containing '@' or ':' must be
# percent-encoded per RFC 3986.
#
#   split_pgurl "postgresql://user:pass@host:5432/db?sslmode=require"
#     -> PGURL_CONN="postgresql://user@host:5432/db?sslmode=require"   PGURL_PASS="pass"
#
# PGURL_PASS is percent-DECODED: libpq decodes passwords inside a URL but takes
# PGPASSWORD literally, so exporting the still-encoded form (e.g. p%40ss) would fail
# authentication for any password that needed encoding.
split_pgurl() {
  local url="$1" rest ui
  rest="${url#*://}"; ui="${rest%%@*}"
  if [ "$ui" != "$rest" ] && [ "${ui#*:}" != "$ui" ]; then
    PGURL_PASS="$(printf '%s' "${ui#*:}" | python3 -c 'import sys,urllib.parse; print(urllib.parse.unquote(sys.stdin.read()), end="")')"
    PGURL_CONN="${url%%://*}://${ui%%:*}@${rest#*@}"
  else
    PGURL_PASS=""; PGURL_CONN="$url"
  fi
}

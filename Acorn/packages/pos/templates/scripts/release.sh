#!/bin/bash
# __APP_NAME__ production release (Acorn POS template — re-render, do not edit). Cuts a
# semver release from `development`:
#   1. preflight (clean tree, on development, in sync, tests pass, tools authed,
#      prod DB has no un-applied migrations)
#   2. merge development -> main (--no-ff) with a "Release vX.Y.Z" commit
#   3. annotated tag vX.Y.Z on the merge commit
#   4. fast-forward development up to main (keep them in lockstep)
#   5. deploy to Cloudflare (npm run deploy)
#   6. push main, development, and the tag to origin — ONLY if the deploy succeeded
#
# Usage: npm run release -- <major|minor|patch>
set -uo pipefail

BUMP="${1:-}"
DRY=""; [ "${2:-}" = "--dry-run" ] && DRY=1
cd "$(cd "$(dirname "$0")/.." && pwd)"   # -> the host root

die()  { printf '\033[31m✗ %s\033[0m\n' "$*" >&2; exit 1; }
info() { printf '\033[36m• %s\033[0m\n' "$*"; }
ok()   { printf '\033[32m✓ %s\033[0m\n' "$*"; }

case "$BUMP" in major|minor|patch) ;; *) die "usage: npm run release -- <major|minor|patch> [--dry-run]";; esac

# ── Preflight ─────────────────────────────────────────────────────────────────
git diff --quiet && git diff --cached --quiet || die "working tree not clean — commit or stash first."
[ "$(git rev-parse --abbrev-ref HEAD)" = "development" ] || die "checkout 'development' first (releases are cut from development)."
# A host outside the workspace vendors @acorn/pos as a tarball; a release candidate
# (…-rc.<sha>) is for testing a module branch and must never reach production.
grep -Eq '"@acorn/pos"[[:space:]]*:[[:space:]]*"[^"]*-rc' package.json && die "package.json pins a release candidate of @acorn/pos — vendor the released tarball first (scripts/vendor-acorn-pos.sh)."

info "fetching origin…"
git fetch --quiet origin || die "git fetch failed."
if git rev-parse --verify --quiet origin/development >/dev/null; then
  behind=$(git rev-list --count development..origin/development)
  [ "$behind" -eq 0 ] || die "development is $behind commit(s) behind origin/development — pull first."
fi
# main is release-only: a previous release must be fully pushed before cutting a new one.
if git rev-parse --verify --quiet origin/main >/dev/null; then
  ahead=$(git rev-list --count origin/main..main 2>/dev/null || echo 0)
  [ "$ahead" -eq 0 ] || die "local 'main' is $ahead ahead of origin/main — a prior release wasn't pushed. Push or roll it back first."
fi

info "running tests…"   # the host suite runs the module's suite too (see package.json test)
if ! npm test >/tmp/__SLUG___release_test.log 2>&1; then
  tail -30 /tmp/__SLUG___release_test.log; die "tests failed — fix before releasing."
fi
ok "tests pass"

npx wrangler whoami >/dev/null 2>&1 || die "not logged into Cloudflare — run: npx wrangler login"
ok "cloudflare authenticated"

# The app must never deploy ahead of the prod schema. When migrations are pending, the
# release offers to apply them HERE — dump prod first (the CLAUDE.md revert-point rule),
# then push — so DB-then-app stays one command. Declining aborts; a later deploy failure
# does NOT roll the DB back (the pre-push dump is the revert point).
info "checking prod DB migration status…"
[ -f .env.local ] || die ".env.local not found (needed for the Supabase migration check)."
set -a; . ./.env.local; set +a
# `--linked` resolves through the CLI's link state, which is NOT guaranteed to be prod
# (e.g. someone linked the dev project while debugging). Refuse unless the linked ref is
# the production project — otherwise the backup (prod) and the push (elsewhere) diverge.
PROD_REF="__PROD_REF__"
case "$PROD_REF" in TODO_*) die "scripts/release.sh was rendered without a production project ref — run: npx acorn-pos render --prod-ref <ref> --dev-ref <ref>";; esac
linked_ref="$(cat supabase/.temp/project-ref 2>/dev/null || true)"
[ "$linked_ref" = "$PROD_REF" ] || die "Supabase CLI is linked to '${linked_ref:-nothing}', not prod ($PROD_REF). Run: supabase link --project-ref $PROD_REF"
check_prod_migrations() {   # sets UPTODATE / PENDING from a fresh dry-run
  local json
  json="$(supabase db push --dry-run --linked --output-format json 2>/dev/null)"
  UPTODATE="$(printf '%s' "$json" | python3 -c "import sys,json;print(json.load(sys.stdin).get('upToDate'))" 2>/dev/null || true)"
  PENDING="$(printf '%s' "$json" | python3 -c "import sys,json;print(', '.join(json.load(sys.stdin).get('migrations',[])))" 2>/dev/null)"
}
check_prod_migrations
case "$UPTODATE" in
  True) ok "prod DB up to date" ;;
  False)
    printf '\033[33m! prod DB has un-applied migration(s): %s\033[0m\n' "${PENDING:-unknown}"
    if [ -n "$DRY" ]; then
      info "dry run — would back up prod, then 'supabase db push --linked' before the release."
    else
      printf 'Back up prod and push them to PRODUCTION now, as part of this release? [y/N] '
      read -r mig; { [ "$mig" = y ] || [ "$mig" = Y ]; } || die "aborted — prod DB left untouched."
      info "backing up prod (pre-migration dump — takes a few minutes)…"
      bash scripts/backup_prod_db.sh || die "backup FAILED — migrations NOT pushed (never change the DB without a fresh dump)."
      info "pushing migrations to prod…"
      supabase db push --linked --yes || die "supabase db push failed — fix and re-run; nothing was merged or deployed yet."
      check_prod_migrations
      [ "$UPTODATE" = "True" ] || die "prod still reports pending migrations after the push — investigate before releasing."
      ok "migrations applied to prod (backup taken first)"
    fi ;;
  *) die "couldn't determine prod migration status (supabase db push --dry-run). Check manually before releasing." ;;
esac

# ── Compute next tag ──────────────────────────────────────────────────────────
# Tags are prefixed per release line (Grove holds several): __TAG_PREFIX__X.Y.Z.
last="$(git tag --list '__TAG_PREFIX__*' --sort=-v:refname | head -1)"; [ -z "$last" ] && last="__TAG_PREFIX__0.0.0"
IFS='.' read -r MA MI PA <<<"${last#__TAG_PREFIX__}"
case "$BUMP" in
  major) MA=$((MA+1)); MI=0; PA=0 ;;
  minor) MI=$((MI+1)); PA=0 ;;
  patch) PA=$((PA+1)) ;;
esac
TAG="__TAG_PREFIX__${MA}.${MI}.${PA}"
git rev-parse --verify --quiet "refs/tags/$TAG" >/dev/null && die "tag $TAG already exists locally."

OLD_MAIN="$(git rev-parse main)"
DEV_SHA="$(git rev-parse --short development)"

if [ -n "$DRY" ]; then
  ok "dry run — preflight passed; would release $TAG from development $DEV_SHA. No changes made."
  exit 0
fi

# ── Confirm ───────────────────────────────────────────────────────────────────
printf '\n\033[1mRelease %s\033[0m  (from development %s → last tag %s)\n' "$TAG" "$DEV_SHA" "$last"
printf '  merge development → main (--no-ff) · tag %s · ff development → main · deploy · push\n' "$TAG"
printf 'Proceed? [y/N] '; read -r ans; { [ "$ans" = y ] || [ "$ans" = Y ]; } || die "aborted."

# ── Merge + tag (local, reversible) ───────────────────────────────────────────
git checkout main >/dev/null 2>&1 || die "checkout main failed."
if ! git merge --no-ff development -m "Release $TAG"; then
  git merge --abort 2>/dev/null; git checkout development >/dev/null 2>&1
  die "merge conflict merging development into main — resolve manually."
fi
git tag -a "$TAG" -m "Release $TAG"
git checkout development >/dev/null 2>&1
git merge --ff-only main >/dev/null 2>&1 || die "could not fast-forward development to main."
ok "merged, tagged $TAG, and advanced development"

# ── Deploy (prod) ─────────────────────────────────────────────────────────────
info "deploying to Cloudflare (npm run deploy)…"
if ! npm run deploy; then
  printf '\n\033[31mDeploy FAILED — nothing was pushed to origin.\033[0m\n'
  printf 'The release commit + tag %s exist locally but are unpushed. Either:\n' "$TAG"
  printf '  retry:    npm run deploy && git push origin main development %s\n' "$TAG"
  printf '  roll back: git tag -d %s && git branch -f main %s && git reset --hard %s\n' "$TAG" "$OLD_MAIN" "$DEV_SHA"
  exit 1
fi
ok "deployed to production"

# ── Push (only after a successful deploy) ─────────────────────────────────────
git push origin main development "$TAG" || die "deploy OK but push failed — run: git push origin main development $TAG"
printf '\n\033[32m🎉 Released %s — main + development + tag pushed, app live.\033[0m\n' "$TAG"

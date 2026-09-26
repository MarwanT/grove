#!/bin/bash
# Release @acorn/pos: bump, changelog check, merge development → main (--no-ff), tag
# acorn-pos-vX.Y.Z, pack the tarball, push. No deploy — each host releases itself.
# Rules in Acorn/packages/pos/docs/releasing.md.
#
# Usage: Acorn/scripts/release-pos.sh <major|minor|patch> [--dry-run]     (from the Grove root)
set -uo pipefail

BUMP="${1:-}"
DRY=""; [ "${2:-}" = "--dry-run" ] && DRY=1
cd "$(cd "$(dirname "$0")/../.." && pwd)"   # -> Grove/
PKG=Acorn/packages/pos
DIST=Acorn/dist
TAG_PREFIX=acorn-pos-v

die()  { printf '\033[31m✗ %s\033[0m\n' "$*" >&2; exit 1; }
info() { printf '\033[36m• %s\033[0m\n' "$*"; }
ok()   { printf '\033[32m✓ %s\033[0m\n' "$*"; }

case "$BUMP" in major|minor|patch) ;; *) die "usage: Acorn/scripts/release-pos.sh <major|minor|patch> [--dry-run]";; esac

# ── Preflight ─────────────────────────────────────────────────────────────────
git diff --quiet && git diff --cached --quiet || die "working tree not clean — commit or stash first."
[ "$(git rev-parse --abbrev-ref HEAD)" = "development" ] || die "checkout 'development' first (releases are cut from development)."

info "fetching origin…"
git fetch --quiet origin || die "git fetch failed."
if git rev-parse --verify --quiet origin/development >/dev/null; then
  behind=$(git rev-list --count development..origin/development)
  [ "$behind" -eq 0 ] || die "development is $behind commit(s) behind origin/development — pull first."
fi
if git rev-parse --verify --quiet origin/main >/dev/null; then
  ahead=$(git rev-list --count origin/main..main 2>/dev/null || echo 0)
  [ "$ahead" -eq 0 ] || die "local 'main' is $ahead ahead of origin/main — a prior release wasn't pushed. Push or roll it back first."
fi

# ── Compute the version ───────────────────────────────────────────────────────
last="$(git tag --list "${TAG_PREFIX}*" --sort=-v:refname | head -1)"; [ -z "$last" ] && last="${TAG_PREFIX}0.0.0"
IFS='.' read -r MA MI PA <<<"${last#"$TAG_PREFIX"}"
case "$BUMP" in
  major) MA=$((MA+1)); MI=0; PA=0 ;;
  minor) MI=$((MI+1)); PA=0 ;;
  patch) PA=$((PA+1)) ;;
esac
VERSION="${MA}.${MI}.${PA}"
TAG="${TAG_PREFIX}${VERSION}"
git rev-parse --verify --quiet "refs/tags/$TAG" >/dev/null && die "tag $TAG already exists locally."
grep -q "^## ${VERSION} " "$PKG/CHANGELOG.md" || die "$PKG/CHANGELOG.md has no '## ${VERSION} …' section — write it (with the level and the upgrade notes) first."
# The section is written as "## X.Y.Z — unreleased · LEVEL" while the work is on development;
# the release commit dates it and names the tag, so the packed CHANGELOG says when it shipped.
grep -q "^## ${VERSION} — unreleased · " "$PKG/CHANGELOG.md" || die "$PKG/CHANGELOG.md: the '## ${VERSION}' heading must read '## ${VERSION} — unreleased · <LEVEL>' (the script dates it)."

# ── The merge gate (releasing.md) ─────────────────────────────────────────────
info "running the root suite, typecheck and lint…"
npm test >/tmp/acorn_pos_release_test.log 2>&1 || { tail -30 /tmp/acorn_pos_release_test.log; die "tests failed."; }
npm run typecheck >/tmp/acorn_pos_release_tsc.log 2>&1 || { tail -30 /tmp/acorn_pos_release_tsc.log; die "typecheck failed."; }
npm run lint >/tmp/acorn_pos_release_lint.log 2>&1 || { tail -30 /tmp/acorn_pos_release_lint.log; die "lint failed."; }
ok "suite, typecheck, lint"

if [ "$last" != "${TAG_PREFIX}0.0.0" ] && ! git diff --quiet "$last" -- "$PKG/supabase"; then
  info "SQL changed since $last — running the proofs (Docker)…"
  bash "$PKG/scripts/db-proofs.sh" >/tmp/acorn_pos_release_proofs.log 2>&1 || { tail -30 /tmp/acorn_pos_release_proofs.log; die "proofs failed."; }
  ok "proofs"
else
  ok "no SQL change since $last"
fi

info "building DoubleJ…"
( cd DoubleJ && npx --no-install next build >/tmp/acorn_pos_release_doublej.log 2>&1 ) || { tail -30 /tmp/acorn_pos_release_doublej.log; die "DoubleJ next build failed."; }
ok "DoubleJ builds"

printf 'Mallool candidate check (releasing.md §4): type the rc version that passed, or "none" for a change with no Mallool consequence: '
read -r RC
case "$RC" in ""|n|N) die "aborted — the Mallool candidate check is part of the gate.";; esac

if [ -n "$DRY" ]; then
  ok "dry run — would release $TAG (Mallool check: $RC). No changes made."
  exit 0
fi

# ── Bump, merge, tag, pack, push ──────────────────────────────────────────────
printf '\n\033[1mRelease %s\033[0m  (from development %s, last %s)\nProceed? [y/N] ' "$TAG" "$(git rev-parse --short development)" "$last"
read -r ans; { [ "$ans" = y ] || [ "$ans" = Y ]; } || die "aborted."

OLD_MAIN="$(git rev-parse main)"; OLD_DEV="$(git rev-parse development)"
ROLLBACK="git tag -d $TAG; git branch -f main $OLD_MAIN; git checkout development && git reset --hard $OLD_DEV"
npm pkg set version="$VERSION" -w @acorn/pos >/dev/null || die "npm pkg set failed."
# npm pkg set touches only the package's manifest; the root lockfile carries the workspace
# package's version too and must follow, or the next npm install dirties the tree.
npm install --package-lock-only --ignore-scripts --no-audit --no-fund >/dev/null 2>&1 || { git checkout -q -- "$PKG/package.json" package-lock.json; die "lockfile sync failed."; }
sed -i '' "s/^## ${VERSION} — unreleased · /## ${VERSION} — $(date +%F) · tag ${TAG} · /" "$PKG/CHANGELOG.md"
git add "$PKG/package.json" "$PKG/CHANGELOG.md" package-lock.json
git commit -q -m "Release @acorn/pos v${VERSION}" || die "release commit failed."
git checkout -q main || die "checkout main failed."
if ! git merge --no-ff development -m "Release @acorn/pos v${VERSION}"; then
  git merge --abort 2>/dev/null; git checkout -q development; git reset -q --hard "$OLD_DEV"
  die "merge conflict merging development into main — resolve manually (development reset to $OLD_DEV)."
fi
git tag -a "$TAG" -m "@acorn/pos v${VERSION} — Mallool candidate check: ${RC}"
git checkout -q development && git merge -q --ff-only main || die "could not fast-forward development to main."
mkdir -p "$DIST"
npm pack -w @acorn/pos --pack-destination "$DIST" >/tmp/acorn_pos_release_pack.log 2>&1 || die "npm pack failed — merged and tagged but not packed; retry: npm pack -w @acorn/pos --pack-destination $DIST; or roll back: $ROLLBACK"
TGZ="$DIST/acorn-pos-${VERSION}.tgz"
[ -f "$TGZ" ] || die "expected $TGZ after npm pack — merged and tagged; roll back: $ROLLBACK"
ok "merged, tagged $TAG, packed $TGZ ($(shasum -a 256 "$TGZ" | cut -c1-16)…)"

git push origin main development "$TAG" || die "push failed (it may be partial) — run: git push origin main development $TAG"
printf '\n\033[32m🎉 Released %s.\033[0m\n  tarball: %s\n  sha256:  %s\n  Mallool: scripts/vendor-acorn-pos.sh %s\n' "$TAG" "$TGZ" "$(shasum -a 256 "$TGZ" | cut -d' ' -f1)" "$(cd "$DIST" && pwd)/acorn-pos-${VERSION}.tgz"
printf '  roll back (before anyone pulls; then git push --force-with-lease and delete the remote tag): %s\n' "$ROLLBACK"

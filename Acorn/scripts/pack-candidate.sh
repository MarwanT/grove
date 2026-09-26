#!/bin/bash
# Pack the CURRENT branch of @acorn/pos as a release candidate for a host to test before
# the change merges: <next version>-rc.<short sha>. The version is set only inside the
# tarball; package.json is restored, so the tree is as clean as it was. A host's rendered
# release.sh refuses to release with an -rc dependency (docs/releasing.md).
#
# Usage: Acorn/scripts/pack-candidate.sh [<dest dir>]     (from anywhere in Grove; dest defaults to Acorn/dist)
set -euo pipefail
cd "$(cd "$(dirname "$0")/../.." && pwd)"   # -> Grove/
PKG=Acorn/packages/pos
DEST="${1:-Acorn/dist}"
TAG_PREFIX=acorn-pos-v

die() { printf '\033[31m✗ %s\033[0m\n' "$*" >&2; exit 1; }

git diff --quiet -- "$PKG/package.json" && git diff --cached --quiet -- "$PKG/package.json" || die "$PKG/package.json has uncommitted changes — commit or stash first."
last="$(git tag --list "${TAG_PREFIX}*" --sort=-v:refname | head -1)"; [ -z "$last" ] && last="${TAG_PREFIX}0.0.0"
IFS='.' read -r MA MI PA <<<"${last#"$TAG_PREFIX"}"
NEXT="${MA}.$((MI+1)).0"                       # a candidate is always "the next minor"; the release decides the real level
SHA="$(git rev-parse --short HEAD)"
VERSION="${NEXT}-rc.g${SHA}"                  # g-prefixed: an all-digit sha with a leading zero is not valid semver

mkdir -p "$DEST"
restore() { git checkout -q -- "$PKG/package.json"; }   # exact bytes back (npm pkg set reformats; it never touches the lockfile)
trap restore EXIT
npm pkg set version="$VERSION" -w @acorn/pos >/dev/null
npm pack -w @acorn/pos --pack-destination "$DEST" >/tmp/acorn_pos_pack_candidate.log 2>&1 || { tail -20 /tmp/acorn_pos_pack_candidate.log; die "npm pack failed."; }
TGZ="$DEST/acorn-pos-${VERSION}.tgz"
[ -f "$TGZ" ] || die "expected $TGZ after npm pack."
printf '\033[32m✓ candidate %s\033[0m\n  %s\n  sha256 %s\n  Mallool (on a feature branch): scripts/vendor-acorn-pos.sh %s\n' "$VERSION" "$TGZ" "$(shasum -a 256 "$TGZ" | cut -d' ' -f1)" "$(cd "$DEST" && pwd)/acorn-pos-${VERSION}.tgz"

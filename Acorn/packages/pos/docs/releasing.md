# Releasing `@acorn/pos`

Two hosts depend on the package: DoubleJ inside the Grove workspace, Mallool in its own
repository through a vendored tarball. This is how a change gets to either without
reaching the other's production by accident. Decided in
`Grove/docs/acorn-pos-stage3-plan-2026-09-15.md` §3.2.

## The version and the tag

`package.json` `version` is the source of truth. The `CHANGELOG.md` section is written on
`development` as the work lands, headed `## X.Y.Z — unreleased · LEVEL`. A release is the
commit "Release @acorn/pos vX.Y.Z" that bumps the version, syncs the root lockfile and dates
that heading (`— <date> · tag acorn-pos-vX.Y.Z · LEVEL`), merged `--no-ff` into `main` and
tagged there.
`Acorn/scripts/release-pos.sh <major|minor|patch>` does all of it and packs the tarball.

## What the level means for a host

Semver's `0.x` reading ("minor is breaking") is replaced by this rule. Every CHANGELOG
section names its level and the host actions.

| Level | The host must | Examples |
|---|---|---|
| **PATCH** | reinstall, deploy. `mount --check`, `sync --check` and the contract test are unaffected | a TypeScript or CSS fix; a copy change; a new export |
| **MINOR** | reinstall, then `sync` and/or `mount` (the contract test says which), `db push` if a module migration arrived (database before app), deploy. Hand-written host files untouched; a new config field is optional | a new route or page; a new module migration; a service-worker template change (which bumps the cache suffix for every host); a new CLI flag; a new port |
| **MAJOR** | change a hand-written host file or host data; planned with the host and reviewed | a change to `AcornPosConfig` (a required field, a rename), to `createAuthMiddleware` options, to the mount-file shape, to `MIDDLEWARE_MATCHER`, to a page URL or a role gate; a rule in `docs/invariants.md`; a module migration that changes the meaning of existing rows or the payload keys and verdicts of a SQL function a host wrapper calls (`record_sale`, `acorn_pos_sale_replay_verdict`, the stamp trigger); a rename of a module column a host trigger reads |

A change to `docs/invariants.md` is MAJOR by definition.

## Before a module change merges into `development`

`development` must be releasable for either host on any day. So module work stays on
its feature branch until all of this is green, and a change a host should not receive
yet is one that has not merged yet:

1. Grove root: `npm test`, `npm run typecheck`, `npm run lint` — the module suite and
   DoubleJ's, including its contract test.
2. `scripts/db-proofs.sh` when `supabase/**` changed; the result in the commit message.
3. `cd DoubleJ && npx --no-install next build`; if the change needs a DoubleJ mount or
   config update, it lands on the same branch.
4. The Mallool candidate check: `Acorn/scripts/pack-candidate.sh <dir>` packs the branch as
   `<next>-rc.<sha>`; in Mallool, on a Mallool feature branch,
   `scripts/vendor-acorn-pos.sh <tgz>` installs it and runs Mallool's `npm test` and
   `next build`; for a SQL change Mallool's replay harness runs against the candidate's
   migration files. The release script asks for the rc version that passed and records it
   in the tag message. Grove never runs Mallool's checks itself.

## How each host pins and upgrades

- **DoubleJ** pins by the Grove commit its Worker was built from, tagged `doublej-vX.Y.Z`
  on `main`. It upgrades by running its rendered `scripts/release.sh`, which merges
  `development` into `main` — so it takes whatever `development` holds, which is why the
  gate above exists. There is no hotfix-off-`main` flow.
- **Mallool** pins by the tarball version in `package.json` and upgrades by vendoring the
  released tarball (`scripts/vendor-acorn-pos.sh`), then its own release. A candidate can
  be tested on a Mallool feature branch without touching Grove's `development`.

## The release

`Acorn/scripts/release-pos.sh <major|minor|patch> [--dry-run]`, from the Grove root on a
clean `development`:

1. `git fetch origin`; refuse if `development` is behind or local `main` is ahead.
2. Root `npm test`, `typecheck`, `lint`; `db-proofs.sh` if `supabase/**` changed since the
   last `acorn-pos-v*` tag; `next build` in DoubleJ.
3. The CHANGELOG has a `## X.Y.Z — unreleased · LEVEL` section for the new version.
4. The prompt: "Mallool candidate check passed? type the rc version" (or `none` for a
   change with no Mallool consequence, recorded as such).
5. Bump `package.json` and the root lockfile, date the CHANGELOG heading, commit, merge
   `--no-ff` into `main`, tag, fast-forward `development`, `npm pack` into `Acorn/dist/`
   (gitignored), print the sha256 and the rollback line, `git push origin main development <tag>`.

No deploy: DoubleJ's release deploys DoubleJ; Mallool's release deploys Mallool.

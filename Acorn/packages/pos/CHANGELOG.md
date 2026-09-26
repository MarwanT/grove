# @acorn/pos — changelog

Levels per `docs/releasing.md`: PATCH (reinstall), MINOR (reinstall + `sync`/`mount`/`db push`),
MAJOR (a hand-written host file or host data changes).

## 0.2.0 — 2026-09-26 · tag acorn-pos-v0.2.0 · MINOR

The Stage 3 slice: what a host in another repository needs.

- The `acorn-pos` CLI runs from a host's `node_modules` (it strips its own types).
- `acorn-pos.json`: `exclude` manifest entries the host keeps its own versions of,
  `swShell` for a service-worker shell other than `paths.home`, `preBaselineMigrations:
  allow` for a migration history that predates the module. Read by the CLI and by
  `assertHostMounts` / `assertMigrationsSynced`.
- `render --no-bootstrap` (the host already has `profiles`) and `--no-reset-sql`;
  `templates/scripts/local-user.sh`.
- The rendered `release.sh` refuses to release with an `-rc` `@acorn/pos` dependency.
- `reqJson`, `getJson`, `postJson`, `patchJson`, `deleteJson` exported from
  `@acorn/pos/core/client` so a host composes its endpoints on the same semantics.
- The tarball now ships `docs/`, `scripts/db-proofs.sh` and this file.
- `docs/releasing.md`; `Acorn/scripts/release-pos.sh` and `pack-candidate.sh`.

**Upgrade notes.** DoubleJ: nothing to do (its scripts were re-rendered on the branch; no
SQL). Mallool: first vendoring — `Grove/docs/acorn-pos-stage3-plan-2026-09-15.md` §7.

## 0.1.0 — 2026-09-26 · tag `acorn-pos-v0.1.0`

The module as extracted from Mallool (Stage 1) and proven by DoubleJ in production since
2026-09-15 (Stage 2): the four layers, the three baseline migrations plus the whole-pounds
migration, the 22 proofs, the CLI, the templates, the docs. `package.json` still read
`0.1.0-dev` at the tag; 0.2.0 is the first release the script cuts.

# @acorn/pos — changelog

Levels per `docs/releasing.md`: PATCH (reinstall), MINOR (reinstall + `sync`/`mount`/`db push`),
MAJOR (a hand-written host file or host data changes).

## 0.3.0 — unreleased · MINOR

LBP payments can be taken to a cash step, so a drawer of notes balances at the day close.

- `currencies.secondary.cashStep` (optional; absent = whole pounds, as before) and the
  matching `acorn_pos_settings.lbp_cash_step` (default 1), new module migration
  `20261227000001_acorn_pos_lbp_cash_step.sql`: `record_sale` and `amend_sale_tip` record
  each LBP leg to the nearest multiple. USD amounts, revenue and past rows do not change.
- With a step the checkout and quick sale say "Collect N LBP" instead of "≈ N LBP".
- A split payment in LBP now shows its LBP amount on both surfaces; it showed none.
- A server-side bill shows the LBP the ledger recorded instead of converting again.
- `lbpDue` exported from `@acorn/pos/core/money`.

**Upgrade notes.** `sync`, `db push`, deploy. DoubleJ: its own migration
`20261227000002_host_lbp_cash_step.sql` sets the step to 1,000. Mallool: nothing to set;
without a step only the split-payment LBP line is new.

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

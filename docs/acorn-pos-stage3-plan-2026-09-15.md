Approved 2026-09-15 by Marwan. Refines §5.3 of `acorn-pos-extraction-plan-2026-09-08.md`. Nothing in this plan touches Mallool's repository or databases until Marwan runs the Mallool-side steps from a Mallool session (§13).

# Stage 3 — Mallool re-integration, detailed plan (2026-09-15)

## 1. Context

`@acorn/pos` was extracted from Mallool's in-tree POS (Stage 1) and DoubleJ, its first host, is live on it at `doublej.balloota.com` (Stage 2, deployed from Grove's `development`). Mallool still runs its own copy of the POS in production at `acorn.mallool.com`: repo `MarwanT/mallool`, HEAD `02f8a6d` = tag `v0.2.0`, nothing committed since; its own Supabase project with live data; its hosted dev project deleted on 2026-09-10. Stage 3 makes Mallool the second host. The acceptance criterion is that Mallool behaves identically afterwards — same routes, same UI, same database rows for the same actions, same offline behaviour on the installed tills — with the exceptions enumerated in §4, each decided earlier and each covered by a test.

Sources for this plan: the module docs as landed (`Acorn/packages/pos/docs/*.md`), the two `DEBT.md` files, and three read-only surveys of Mallool at `02f8a6d`: its 68 migrations plus the maintained `supabase/schema.sql` mirror, its app tree (143 files under `app/`, 46 route handlers, 37 test files), and its scripts and configuration. The module's CLI, templates and testing surface were read in Grove. No Mallool file was modified; no database was contacted.

## 2. Scope and deliverables

**Delivers**
- The three decisions (§3): how Mallool consumes the module, how the module is versioned with two hosts, and the working model for a module fix that must not leak into DoubleJ's production.
- A module release `@acorn/pos` 0.2.0 carrying the changes Mallool needs (§6): the CLI working from `node_modules`, mount exclusions, a `render --no-bootstrap` flag, templates that tolerate a local dev stack, the request helpers exported, `docs/releasing.md`, a `CHANGELOG.md`, and the release and candidate scripts. No SQL change: the four shipped migrations already express everything Mallool needs.
- DoubleJ moved from "deployed from `development`" to "deployed from `main` by its release script", with the first tags `acorn-pos-v0.1.0` and `doublej-v0.1.0`.
- The Mallool adoption on a Mallool feature branch (§7): the vendored tarball, the mount, the deletion of the moved code, the ports, the handover wrapper, the adoption migration with its `schema.sql` mirror and its rollback script, the re-rendered scripts, the local dev stack, the contract test, and the docs.
- The verification harness in Mallool's repo (§8): the golden replay, the schema and mirror checks, the rollback check, and the production-replica checks, all on plain Docker; the read-only drift check Marwan runs against production.
- A release `v0.3.0` of Mallool by its own `release.sh`, with a rehearsed rollback.
- **The Mallool session prompt** (`docs/PROMPT-mallool-stage3-2026-09-XX.md`, §13): the last Grove commit of the stage, written once `acorn-pos-v0.2.0` exists, and sent verbatim to a Mallool session to run the M-sequence. Grove's execution "is done and ready" when that file is committed and pushed.
- Grove pushed to `origin` (`git@github.com:MarwanT/grove.git`, added by Marwan on 2026-09-15, empty today): `development`, `main` and the tags at G0, then by every release script. This plan is the request to push; nothing else pushes.

**Does not deliver**: any restaurant feature; a second till; consolidation of the code both sides keep a copy of (§7.5, recorded as debt); Mallool's unrelated clean-ups (`recharts`, the dead Python scripts) beyond a debt line each.

**Done criterion**: Mallool `npm test` green with the contract test in it; `next build` and `opennextjs-cloudflare build` green; the harness green (replay diff empty under the §8.2 projection; mirror check equal; rollback check equal; production-replica checks equal); the drift check against production showed no unexplained difference; the dev smoke on the production replica passed; `release.sh` ran the backup, the push and the deploy; the production smoke passed; the rollback commands were never needed. Then `CLAUDE.md` in both repos updated.

## 3. The three questions

### 3.1 How Mallool consumes `@acorn/pos`

The facts that decide it (from the Grove survey): the CLI locates the package through its own file URL and the host through the working directory; the five host assertions resolve the package root from `import.meta.url`; nothing in `bin/` or `src/testing/` assumes the Grove workspace. Two things do: DoubleJ's Tailwind `@source "../../Acorn/packages/pos/src"` (a host line, not generated), and the CLI's reliance on Node's built-in type stripping, which Node refuses for files under `node_modules` (`ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING`). `private: true` blocks `npm publish`, not `npm pack`. There is no build step; the tarball ships TypeScript source and `transpilePackages` compiles it in the host, as the workspace symlink does today. `files` ships `src`, `supabase`, `assets`, `bin`, `templates` — the CLI, the migrations and the templates travel; the proofs runner and the docs do not (fixed in 0.2.0).

| Axis | **A — vendored tarball (recommended)** | B — Mallool joins the Grove workspace | C — GitHub Packages | D — git dependency on a subtree-split branch |
|---|---|---|---|---|
| Mechanism | `npm pack -w @acorn/pos` → `MalloolApp/vendor/acorn-pos-<v>.tgz`; `"@acorn/pos": "file:vendor/acorn-pos-<v>.tgz"`; npm copies it under `node_modules` (no symlink); the lockfile records `resolved` + `integrity` | `git subtree add` Mallool into `Grove/Mallool/`; one lockfile at the root; `"@acorn/pos": "*"` | Grove pushed to GitHub; `npm publish` to `npm.pkg.github.com` with a PAT in both repos' `.npmrc`; `"@acorn/pos": "0.2.0"` | `git subtree split --prefix Acorn/packages/pos` pushed to a remote branch; `"@acorn/pos": "github:…#acorn-pos-v0.2.0"` |
| Mallool's `release.sh` | Unchanged in shape: an upgrade is an ordinary commit (tarball + `package.json` + lockfile + synced files). Its preflight gains the contract test through `npm test` and a refusal of `-rc` specs | Must move to the Grove root or learn the workspace; the `git tag --list 'v*'` line collides with `acorn-pos-v*` / `doublej-v*`; `main`/`development` become shared with DoubleJ | Unchanged | Unchanged |
| `outputFileTracingRoot` / OpenNext | Nothing to set: the package is inside `MalloolApp/`, one lockfile there; no monorepo shim. The spike (§8.1) confirms no "inferred workspace root" warning | Root climbs to `Grove/`; the shim appears (as DoubleJ) | As A | As A |
| Contract test and `acorn-pos mount\|sync` | Work from `node_modules` once the CLI strips its own types (0.2.0). vitest inlines `.ts` from `node_modules` by default (vite-node's inline rule), so `@acorn/pos/testing` loads; the spike proves it | As DoubleJ today | As A | As A |
| How a fix reaches Mallool | Release in Grove → `npm pack` → `scripts/vendor-acorn-pos.sh <tgz>` in Mallool (copy, bump, `npm install`, `sync`, `mount`, `npm test`) → commit → Mallool release. Two deliberate steps, one per repo | Instantly, in the working tree — the lockstep Q3 asks to avoid; "pinning" exists only as branch discipline | `npm install @acorn/pos@0.2.1` → commit → release | Bump the ref → `npm install` → commit → release |
| Cost | A ~200 KB binary per version in Mallool's history (old tarballs deleted on upgrade, history keeps them); a pack step; an rc flow for candidates | Relocates Mallool's repo, remote, tags, Claude memory directory, the launchd plist's absolute path; Mallool's project refs land inside Grove, which `CLAUDE.md` forbids; both hosts share one dependency tree | A remote (none exists), a PAT as a secret in two places, `private: true` dropped, `publishConfig`; nothing in git | A remote; a split per release; tags re-created on the split history; the lockfile pins a commit sha |

**Decision: A.** It is the only option that gives each host an independent, visible pin (a version string in `package.json`, an integrity hash in the lockfile) without infrastructure that does not exist today, and it keeps the "Mallool is read-only from Grove" rule intact because the handoff is a file. B is rejected for the reason Q3 exists: a workspace makes a module change visible to both hosts the moment it is saved. C becomes right when a third consumer or a second developer appears; nothing in A blocks moving to it later (the version numbers and the CHANGELOG are the same). D is A with more moving parts.

Mechanics Mallool needs (all in §7): `transpilePackages: ['@acorn/pos']`; `@import "@acorn/pos/styles.css"` and `@source "../node_modules/@acorn/pos/src"` in `globals.css`; the `server-only` vitest alias stub (DoubleJ's `tests/stubs/server-only.ts`); a `.nvmrc` = 22 (Mallool pins no Node today; the CLI needs ≥ 22.6); `acorn-pos.json` listing the manifest entries Mallool does not mount (§6.2).

### 3.2 How Acorn is developed with two hosts

**Version.** `Acorn/packages/pos/package.json` `version` is the source of truth (today `0.1.0-dev`, bumped by nothing). A release is a commit "Release @acorn/pos vX.Y.Z" on `development` that bumps the version and adds the `CHANGELOG.md` section, merged `--no-ff` into `main` and tagged `acorn-pos-vX.Y.Z` there. `main` does not exist in Grove yet; it is created at the first release (§10, step G0). The `0.x` semver convention ("minor is breaking") is replaced by an explicit rule so a host reads the level, not the number:

| Level | Means for a host | Examples |
|---|---|---|
| **PATCH** | Reinstall and deploy. `mount --check`, `sync --check` and the contract test are unaffected | a TypeScript or CSS fix; a copy change; a new export |
| **MINOR** | Reinstall, then `sync` and/or `mount` (the contract test says which), `db push` if a new module migration arrived (database before app), deploy. Hand-written host files untouched; a new config field is optional | a new route or page; a new module migration file; a service-worker template change (which bumps the cache suffix for every host); a new CLI flag; a new port |
| **MAJOR** | A hand-written host file or host data must change; planned with the host, reviewed | a change to `AcornPosConfig` (a required field, a rename), to `createAuthMiddleware` options, to the mount-file shape, to `MIDDLEWARE_MATCHER`, to a page URL or a role gate; a rule in `docs/invariants.md`; a module migration that changes the meaning of existing rows or the payload keys and verdicts of a SQL function a host wrapper calls (`record_sale`, `acorn_pos_sale_replay_verdict`, the stamp trigger); a rename of a module column a host trigger reads |

The rule is written in `docs/releasing.md`; every CHANGELOG section names its level and the host actions ("Upgrade notes"). The invariants doc keeps its own rule: a change there is MAJOR by definition.

**What must be green before a module change merges into `development`** (this is what makes `development` always releasable, which is what lets DoubleJ release at any time without taking an unfinished module change):
1. Grove root `npm test`, `npm run typecheck`, `npm run lint` — the module suite and DoubleJ's suite including its contract test.
2. `scripts/db-proofs.sh` when `supabase/**` changed; the result in the commit message (existing rule).
3. `cd DoubleJ && npx --no-install next build` (and `opennextjs-cloudflare build` before a release). If the change needs a DoubleJ mount or config update, it lands in the same branch.
4. The Mallool candidate check: `Acorn/scripts/pack-candidate.sh <dir>` packs the branch as `0.2.0-rc.<sha>`; in Mallool, on a Mallool feature branch, `scripts/vendor-acorn-pos.sh` installs it and runs `npm test` + `next build`; for a SQL change, Mallool's harness (§8.2) re-runs against the candidate's migration files (it reads them from `node_modules/@acorn/pos/supabase/migrations`, so it tests exactly the vendored bytes). The result is typed into the release script's prompt and recorded in the tag message. This is manual honesty, not automation: Grove never runs Mallool's checks.

**How each host pins and upgrades.** DoubleJ is a workspace member: its pin is the Grove commit its Worker was built from, named by a `doublej-vX.Y.Z` tag on `main`; it upgrades by releasing (its rendered `scripts/release.sh`: tests → `wrangler whoami` → linked ref is prod → dump → `db push` → merge `development` → `main` `--no-ff` → tag → deploy). A DoubleJ release takes whatever `development` holds, which is why items 1–4 above are the merge gate and why **module work stays on its feature branch until it is ready for both hosts** — `development` is releasable for either host on any day, and a module change a host should not receive yet is one that has not merged yet. There is no hotfix-off-`main` flow: the release template requires `development`, and under the gate a DoubleJ-only urgent fix merges into `development` and releases with whatever green module state is there. Mallool pins by tarball version and upgrades by vendoring; a candidate (`-rc`) tarball is packed from the feature branch, so Mallool can test unmerged module work without it touching `development`.

**DoubleJ moves off `development` now.** Yes, as the first step of Stage 3 (G0): create `main` from `development`'s head, tag `acorn-pos-v0.1.0` and `doublej-v0.1.0` there, and from then on DoubleJ deploys only through its release script. Whether the current Worker was built from the head that includes the round-3 fixes is a MANUAL check (§9); if it was not, DoubleJ's first scripted release deploys them and is `doublej-v0.1.0` instead. The two-week soak that §5.3 requires before Mallool's release starts at that tag; the Mallool adoption work does not wait for it, only the Mallool release does.

**The remote.** Grove's `origin` is `git@github.com:MarwanT/grove.git`, created by Marwan on 2026-09-15 and empty. G0 pushes `development`, `main` and the two tags; from then on the release scripts do what Mallool's does — `git fetch origin` in the preflight, refuse when `development` is behind `origin/development` or local `main` is ahead of `origin/main`, and push `main`, `development` and the tag only after a successful deploy (DoubleJ) or after the tag (the module). Feature branches are pushed when a review round starts, so a review can be read from anywhere. The template's remote handling needs no change.

### 3.3 The workflow for a module change found while working on Mallool

| Option | What it means | Verdict |
|---|---|---|
| **Split (recommended)**: module work in a Grove session, Mallool work in a Mallool session with Grove added read-only; the tarball is the only handoff | Two terminals. Grove's rule stays exactly as written; the Mallool session reads Grove's docs and packs candidates but writes nothing into Grove | Each repo keeps its conventions, memory, `REVIEW-LOG.md` and `DEBT.md`; the candidate path is the release path, so what is tested is what ships |
| Grove session with the rule revised ("Mallool writable on its Stage 3 branch, never its databases") | One session edits both repos | Rejected: the rule is the only thing standing between Grove tooling and Mallool's production data, and revising it buys nothing once the handoff is a tarball |
| Mallool session with Grove added writable | One session, Mallool's conventions | Rejected for module work: Grove's checks (`db-proofs.sh`, the DoubleJ build, the root suite) belong to a Grove session that knows Grove's rules |

**Branches.** Grove: `feature/stage3-module` (the 0.2.0 slice, §6) off `development`; later fixes on `feature/<name>`; each merged `--no-ff` into `development` once §3.2 items 1–4 pass; released by `Acorn/scripts/release-pos.sh`. Mallool: `feature/acorn-pos` off `development` (Mallool's `development` = `main` = `02f8a6d` today), merged `--no-ff` after its review rounds, released by `npm run release -- minor` → `v0.3.0`.

**The loop, concretely.** Working on Mallool, a module change is needed → note it → Grove session: branch, change, tests, proofs, DoubleJ build → `pack-candidate.sh` → Mallool session: `vendor-acorn-pos.sh <rc tarball>` on the Mallool feature branch, Mallool's tests, build and harness → back to Grove: review, merge, `release-pos.sh` → Mallool: vendor the release tarball (the script refuses to leave an `-rc` spec on `development`; Mallool's `release.sh` refuses to release one). DoubleJ's production is untouched until its own release is run. What a Grove session may do to Mallool during all this: `git clone` it into the scratchpad for the spike (a read), nothing else.

## 4. Accepted visible deltas — the qualification of "identical"

"Identical" cannot be literal: Stage 1 decided behaviour changes that the extraction plan lists as "deltas a Mallool reader will notice", and Stage 2's smoke fixed two Mallool defects in the module. Each is listed here for sign-off; each is either pinned by a module test or projected out of the replay diff (§8.2).

| # | Delta | Origin | Evidence it is intended |
|---|---|---|---|
| D1 | `sales.channel`, `sales/ledger_entries/tabs.business_date`, `day_closes.amended_at`, `products.unit_cost_usd` exist; `acorn_pos_settings` exists | baseline | proof 14 (convergence); the replay projects the columns out |
| D2 | `amend_day_close` stamps `amended_at` and keeps `closed_at` (Mallool bumps `closed_at`) | Stage 1 defect A3 | proof 09 |
| D3 | `close_day` refuses a future date | Stage 1 open question 2 (assumed yes) | proof 07 |
| D4 | Cashier re-count window is 12 hours from the close or last amendment, not the calendar date | Stage 1 open question 1 | `canCashierRecount` tests |
| D5 | Offline tab checkouts carry their tap instant, so a drain crossing midnight files the sale on the day it was rung | Stage 1 open question 3 | `tabSync.test.ts` |
| D6 | `list_quick_sales` filters `channel = 'quick'` (Mallool's tabs anti-join mis-filed earlier split payments as quick sales); both list functions return `business_date`, `list_pos_sales` returns `channel` | Stage 1 | proof 13; the production-replica check counts the difference (§8.4) |
| D7 | Every LBP native amount is rounded to whole pounds on write and on read; historical fractional rows are not rewritten | module 20260915000001 | proof 15; the replay projects `round()` |
| D8 | The day-close rate input accepts any rate (Mallool's `min="1" step="100"` blocks every real rate); the LBP count input has no 1,000 step | Stage 2 smoke; `Acorn/DEBT.md` | the module form replaces both Mallool forms; no test (no DOM infra) |
| D9 | An owner "Mark reviewed" control on the day-close page, which Mallool's RBAC doc names but Mallool never rendered | `Acorn/DEBT.md` | `routeGates.test.ts` (in-handler gate) |
| D10 | `reopen_tab` no longer posts the compensating stock movements itself; a host trigger does, in the same transaction | §3.3 of the extraction plan | the replay compares `product_movements` |
| D11 | A handover that clamps every line to zero returns without inserting (Mallool inserts the header and deletes it) | §3.3 | the replay's "all-clamped" case: no row either way |
| D12 | `record_sale`, `close_day` lock the settings row; both raise `ACORN_POS_SETTINGS_MISSING` without it | Stage 1 defect A4 | proof 02, the by-hand race |
| D13 | `close_day`'s open-tab guard keys on `tabs.business_date` (Mallool: `opened_at` in Beirut ≤ date) — equal in calendar mode | Stage 1 | proof 07; the replay's "open tab on the previous day" case |
| D14 | The backup env file moves from `~/.mallool/backup.env` to `~/.config/mallool/backup.env`; the launchd schedule becomes daily 04:00 (Mallool: Fri/Sat/Sun 23:00) | Stage 2 convention (`fe1f2e0`); the template's plist | MANUAL; challenge point C7 |
| D15 | The service worker file is re-rendered from the template; if any non-comment byte differs from Mallool's `sw.js`, the cache suffix bumps to `v5` (module MINOR) and installed tills refresh once | the "bump with any SW logic change" rule | the diff in M6 decides; nothing else |

Everything else is meant to be byte-for-byte or row-for-row equal and is checked by §8. If Marwan wants any of D2–D13 reverted for Mallool it is a module change (a mode switch or a config flag), decided before G-commits start.

## 5. Disposition — every item

Legend: **Keep** = unchanged in Mallool; **Mount** = generated by `acorn-pos mount`; **Delete** = removed from Mallool because the module ships it; **New** = written in Mallool; **Module** = a change in `@acorn/pos` 0.2.0; **Defer** = deliberately not done, with the reason; **MANUAL** = Marwan's.

### 5.1 The adoption migration and SQL

| Item | Disposition | Detail |
|---|---|---|
| The four module migrations (`20260909000001..3`, `20260915000001`) | Mount (`acorn-pos sync`) | Copied byte-for-byte into `MalloolApp/supabase/migrations/`; they sort after Mallool's last file (`20260905190000`); no `--include-all` needed. `create table if not exists` skips Mallool's nine tables and keeps every extra column (`sales.order_id`, `products.cost_class`, …); the convergence blocks add `channel`, the three `business_date` columns, `amended_at`, `unit_cost_usd`; file 2 replaces the 16 function bodies (signatures confirmed equal to Mallool's for all 16; the two list functions are dropped first because their return types changed); file 3 adds the four triggers and the grants |
| `channel = 'external' where order_id is not null` | New — first statement of Mallool's adoption migration | The baseline's backfill sets `'tab'` where `tab_id` is set and `'quick'` elsewhere, so handover rows are `'quick'` for the seconds between the two files and `'external'` once the adoption file runs; both apply in one `db push` |
| Business-date backfill in calendar mode | Mount (baseline) — nothing to write | File 1 backfills `sales.business_date = acorn_pos_local_date(occurred_at)`, ledger rows from their sale else their own `occurred_at`, tabs from `opened_at`, through the settings row seeded `Asia/Beirut` / `calendar` in the same file. This is exactly Mallool's read-time rule (`(occurred_at at time zone 'Asia/Beirut')::date` in `day_expected`), so the §8.4 replica check must show every non-stale close's stored `expected_*` equal to a fresh `day_expected` |
| `acorn_pos_settings` row | New — `update … set time_zone = 'Asia/Beirut', business_day_mode = 'calendar'` in the adoption file | Redundant with the seed defaults; written so the choice is visible in Mallool's history. The bootstrap template is not rendered (§5.5) |
| Explicit grants | Mount (baseline file 3) | Mallool has no `grant … on table … to service_role` anywhere (it relies on `BYPASSRLS` and the image's defaults); the baseline adds them for the nine tables and two sequences and the revoke/grant pair for all 22 functions. Idempotent, and the same lock the DoubleJ round found necessary. Mallool's own `alter default privileges … revoke execute on functions from public` stays |
| Whole-pounds rounding of historical rows | Defer | The module rounds on write and on read (`day_expected`); no CHECK constraint is added; rewriting `ledger_entries.amount_original` on live rows changes attested history for no behavioural gain. The replica check (§8.4) shows the read-side rounding changes no closed day's drawer by a whole pound |
| The host inventory triggers | New — in the adoption file | `mallool_sale_lines_draw_stock`: `after insert on sale_lines for each row` — join `sales` for `channel`, `occurred_at`; when `channel in ('quick','tab')` and `products.cost_class = 'produced'` and `product_id is not null`, insert `product_movements (product_id, -qty, 'sale', null, occurred_at)`. `mallool_sales_reopen_restock`: `after update of superseded_at on sales for each row when (old.superseded_at is null and new.superseded_at is not null)` — `+qty 'adjustment'` rows at `now()` with note `'reopen reversal of sale <id>'` for produced lines, exactly `reopen_tab`'s inline block today. Both functions get the revoke/grant pair |
| `record_handover(p_sale jsonb, p_lines jsonb) returns uuid` | New — in the adoption file, per extraction plan §3.3 | Order: lock `orders` (read `cancelled_at`, `delivered_at`), lock `order_items` by `product_id`; `acorn_pos_sale_replay_verdict(id)`: `superseded` → `SALE_SUPERSEDED`, `replay` → return the id; `ORDER_NOT_FOUND` / `ORDER_CANCELLED` / `ORDER_DELIVERED`; clamp each line to `greatest(qty − fulfilled_qty − missing_qty, 0)`, drop zero lines, sum posted total and quantity; posted quantity 0 → return (nothing inserted); rewrite `p_sale` with `subtotal = total = posted`, `discount = 0`, `channel = 'external'`, `amount_original = round(posted × rate)` when LBP; call `record_sale`; `update order_items set fulfilled_qty`; `orders.delivered_at = coalesce(delivered_at, occurred_at)` when complete; `update sales set order_id`; insert the `'handover'` movements itself (the `sale_lines` trigger skips `'external'`). Lock order `orders → order_items → settings → sales` is a superset of today's and cannot deadlock with `close_day` (settings only) or `reopen_tab` (tab → settings) |
| `supabase/schema.sql` mirror | New — append a "Stage 3 adoption" section | The mirror is maintained and current (it carries the last three migrations' verdicts); two recorded incidents came from it drifting. The section holds the four module files and the adoption file verbatim behind a header that names the module files as canonical. The mirror check (§8.3) proves `schema.sql` from empty equals the migrated database |
| Function overload census | New — in the harness and in the drift query | `create or replace` with a different signature would add an overload (PostgREST then refuses the call as ambiguous). Signatures match today; the census pins it: one overload per module function name after adoption, and the production drift query (§8.5) reports `count(*) by proname` |
| `is_owner()`, `handle_new_user()`, `on_auth_user_created` | Keep | Mallool's; the module never references them. `is_owner()` is dead under the service role (recorded in Mallool already) |
| `product_stock` view, `open_demand_by_product()`, `record_stock_adjustment` | Keep | Behind the stock port |
| `create_product(p_product, p_bom)` and Mallool's product routes | Keep | Mallool's catalog stays its own (§5.3) |
| `products.unit_cost_usd` (added by the baseline) | Keep, unused | Nullable/defaulted column the module's cost port would read; Mallool's cost port ignores it. Debt line |
| Rollback script `scripts/acorn-adoption-rollback.sql` | New | Restores the 16 pre-adoption function bodies verbatim from `schema.sql` at `02f8a6d` (drops the module's two list functions first, as file 2 does in the other direction; the two trigger functions `mark_day_close_stale` and `clamp_tab_item_delivered` are among the 16, and the baseline reuses Mallool's trigger names `ledger_marks_close_stale` and `tab_items_clamp_delivered`, so those two triggers simply point at the restored bodies); drops the two stamp triggers `acorn_pos_stamp_sales` / `acorn_pos_stamp_tabs`, the two host triggers and `record_handover`; drops NOT NULL on the three `business_date` columns (the old `record_sale` inserts ledger rows without one; `sales.channel` keeps its `'quick'` default); leaves every added column, the `acorn_pos_*` helpers, `acorn_pos_settings` and the grants in place (additive, harmless to v0.2.0). Re-adoption later is the same `db push` (the baseline's convergence blocks backfill the nulls and restore NOT NULL; proof 97 covers re-apply over data). Checked by §8.3 |
| `reset_pos_data.sql`, `delete_zz_tests.sql` | Keep | Mallool's own operator scripts; the rendered `scripts/reset-pos-data.sql` is deleted after `render` (it wipes only POS tables and would confuse next to Mallool's). Debt: a `render` flag to skip it |

### 5.2 Ports and the seams in TypeScript

| Item | Disposition | Detail |
|---|---|---|
| `CostPort` | New `lib/acorn-ports.ts` | `costPort: CostPort = async (sb) => { const ctx = await loadCostContext(sb); return { unitCost: (id) => productUnitCost(id, ctx) } }` — one context load per sale, N pure calls, exactly the two-phase shape `lib/domain/products/cost.ts` has today. `cost.ts`, `bom.ts`, `lib/pricing.ts` and their tests stay |
| `StockPort` | New `lib/acorn-ports.ts` | `stockPort: StockPort = async (sb, ids) => …` composes `onHandMap(sb)` and `demandByProduct(sb)` and returns entries only for products whose `cost_class = 'produced'` (one `products` query for the ids). The module treats an absent id as untracked, which is what `oversellHits`'s `cost_class !== 'produced'` skip did; `cost_class` never enters the module |
| `POST /api/demand/[id]/handover` | New | Host route under the bakery namespace (the extraction plan sketched `/api/handovers`; the demand namespace already exists in the client and keeps module-owned API dirs clean). `handoverSaleSchema` (`id`, `currency`, `usdLbpRate?`, `lines`), unit costs from the cost port, calls `record_handover`; maps `ORDER_NOT_FOUND` → 404, `ORDER_CANCELLED` / `ORDER_DELIVERED` / `SALE_SUPERSEDED` → 409, as `POST /api/sales` does today for the same strings. `DemandDetailClient` calls `api.demand.handover(order.id, …)` with the same client-minted id discipline |
| `lib/api/client.ts` | Rewrite | `import { api as acornApi } from '@acorn/pos/core/client'`; `export const api = { ...acornApi, demand: { …, handover }, production, inventory, receipts, … }` built on the module's exported `getJson` / `postJson` / `patchJson` / `deleteJson` / `ApiResult` (§6.5), so the "absent `status` means never reached the server" semantic has one owner. `lib/api/client.test.ts` keeps the bakery cases |
| `lib/domain/{tabs,ledger}`, `lib/features/pos/**` and their test files | Delete | The module ships them (`core/tabs`, `core/ledger`, `core/offline`, `core/flows`, `core/client`). The only bakery importers are `/overview` and `/stats` (`salesRevenueAndCogs`, `topProductsByRevenue`, `listPosSales`, `getDayClose`), which switch to `@acorn/pos/core/ledger`; `lib/api/client.ts` is rewritten (above) |
| `lib/domain/money/index.ts` | Keep | Four bakery files import `PRICE_MAX` from it (`(catalog)/products/ProductForm.tsx`, `lib/domain/orders/schema.ts`, `lib/domain/orders/translateDemandIssue.ts`, `lib/domain/products/schema.ts`). The module has the same values in `core/money`; keeping the file is zero diff in the bakery. Debt line (duplicate) |
| `lib/domain/{orders,production,inventory,products}`, `lib/queries`, `lib/services`, `lib/validators`, `lib/hooks`, `lib/pricing.ts` | Keep | Bakery |
| `lib/utils.ts` | Keep, unchanged | `formatUSD`, `formatUSDFine`, `formatGrams`, `cn` and the Beirut helpers still have bakery callers (`/overview`, `/stats`, receipts, production, `BottomNav`); the POS callers are deleted. The module has config-driven copies of the money and calendar helpers. Debt: two copies |
| `lib/api/handlers.ts` (`authedRoute`), `lib/auth/{guard,roles,transientAuth}.ts`, `lib/supabase-server.ts`, `lib/supabase-admin.ts`, `lib/types.ts` | Keep, unchanged | The 27 bakery routes keep Mallool's guard, typed with Mallool's `Database`; the module's `authedRoute` types its client with the module's `Database` (which also declares `profiles`), so it is not a drop-in for bakery handlers. Two copies of the guard is real debt (a fix lands twice); the consolidation trigger is the module's `authedRoute` becoming generic over the database type. `lib/types.ts` keeps the POS table types (harmless, still read by `/stats`) |
| `lib/auth/routeGates.test.ts` | Rewrite | Skips files whose bytes equal `mountFileSource(entry)` for a manifest entry (those are the module's, gated in the module's own test) and classifies the bakery routes as today. Bite: drop `role: 'owner'` from one bakery route |
| `eslint.config.mjs`, `lib/boundaries.test.ts` | Rewrite | `FEATURES` loses `pos`; the `lib/features/**` bans stay for `production`/`finance`; the test's fixture file becomes `lib/domain/orders/lines.ts`. The flat-config replace-not-merge hazard (documented in the file) means the three rule blocks are edited together and the computed config is what the test reads. Bite: import `@/app/x` from a domain file |
| `oversell.ts` + test, `menuGroups.ts` + test, `menuPalette.ts` | Delete | Moved to `core/flows` in Stage 1 |

### 5.3 Routes, pages, mount files, redirects, auth, nav

| Item | Disposition | Detail |
|---|---|---|
| `acorn-pos.json` (host root) | New | `{ "exclude": ["pages/overview", "pages/stats", "pages/products", "pages/products-new", "pages/products-edit", "api/products/index", "api/products/by-id"] }` — the seven manifest entries Mallool keeps its own versions of (§6.2). DoubleJ has no file = mounts all 29 |
| The 22 mounted files | Mount | 5 pages: `app/(pos)/pos/page.tsx`, `(pos)/pos/history/page.tsx`, `(pos)/pos/tables/[id]/page.tsx`, `(pos)/day-close/page.tsx`, `(pos)/settings/menu-sections/page.tsx`; 17 routes: `api/tabs/**` (9), `api/sales/**` (3), `api/day-closes/**` (2), `api/menu-sections/**` (2), `api/sign-out`. Each two lines: `import '@/lib/acorn-pos'` + the re-export. The URL surface is unchanged: `/day-close` moves from the `(finance)` group to `(pos)` and `/settings/menu-sections` from `(protected)` to `(pos)`, and all five group layouts are the same five-line `<AppShell>` wrapper, so the rendered shell is identical |
| Mallool's copies of those 22 (and their components) | Delete, in the same commit as the mount | `(pos)/pos/{page,PosHome,PosClient,MenuPicker,SaleDateEditor,SyncPill,usePosBack}.tsx`, `(pos)/pos/history/page.tsx`, `(pos)/pos/tables/{TablesBoard,PaymentFields,usePayment,payment,attemptGate,dbError}.*` and `tables/[id]/*`, the whole `(finance)/` group, `(protected)/settings/menu-sections/*`, the 17 route files. Two pages at one URL fail `next build`, so mount and delete are one commit |
| `/overview`, `/stats`, `/products{,/new,/[id]}`, `/api/products/**`, `/settings` index | Keep (excluded) | Mallool's overview shows to-bake and open orders; its stats page adds the bakery cost split; its catalog form is class-discriminated with a BOM (`cost_class`, `recipe_id`, `buy_price_usd`, `labor_cost_usd`); the module's product page would show a misleading `unit_cost_usd` field |
| `/pos/tables`, `/pos/sale`, `/pos/tables/history`, `/pos/sale/history` | Keep | Four one-line page redirects to `/pos` and `/pos/history`. They are pages, not module API paths, so `mount --check` ignores them; moving them into `legacyRedirects` (the extraction plan's sketch) changes a 307 from a Server Component into a 307 from the edge for no gain |
| `/today → /overview` | Rewrite as `legacyRedirects: { '/today': '/overview' }` | The module helper implements the same prefix rule and status; Mallool's hand-written middleware becomes `createAuthMiddleware({ loginPath: '/login', homePath: '/overview', legacyRedirects })` plus the literal matcher (already identical to `MIDDLEWARE_MATCHER`). The 401-JSON-for-API, 303-for-non-GET, `/api/sign-out` exemption and the offline classification are the module's, extracted from this file |
| `app/(auth)/**` (login, forgot/reset password, `/auth/confirm`, `AuthShell`) | Keep | Host-owned; `LoginForm` keeps `lib/supabase.ts`. Auth email, Site URL, templates untouched |
| `components/{AppShell,BottomNav,SignOutBar}.tsx`, the five group `layout.tsx` | Keep | `AppShell` imports `createServerSupabaseClient` and `currentRole` from Mallool's own `lib/` (kept). `BottomNav`'s six entries and the owner filter unchanged; `SignOutBar` posts to the module's `/api/sign-out`, which redirects to `paths.login` = `/login` as today |
| `app/layout.tsx` | Rewrite | `<AcornPosProviders config={acornPos.clientConfig}>` replaces `RegisterSW ▸ OutboxProvider ▸ TabSyncProvider ▸ … + SyncBanners` (the provider bundles those four); metadata, viewport, fonts, body classes unchanged |
| `components/{OutboxProvider,TabSyncProvider,SyncBanners,useEngineState,RegisterSW}.tsx` | Delete | In `@acorn/pos/react` |
| `components/{ProductPicker,EntityPicker,ProductCostCard,CustomerPicker,IngredientPicker,StorePicker,KindChip}.tsx` | Keep | Bakery |
| `app/globals.css` | Edit | `@import "@acorn/pos/styles.css"; @source "../node_modules/@acorn/pos/src";` after the Tailwind import; the local `.no-scrollbar` block is removed (the module's `styles.css` is that block) |
| `public/manifest.json` | Keep, byte-for-byte | `id: "/pos/tables"` is the installed PWA's identity and is frozen; `start_url: /pos` |
| `public/sw.js` | Mount (`sync` renders it with `swCacheName: 'mallool'` → `mallool-v4`) | Compared byte-for-byte with today's file in M6; comments aside, any difference is a module SW change and bumps the suffix (D15). `RegisterSW` in the provider registers `/sw.js?dev=1` in development as today |
| IndexedDB | Keep | `idbName: 'mallool-pos'` in the config; both trees open version 3 with the same stores, so an installed till's outbox and tab store are read as they are. The Web Lock name `pos-tab-sync` is the same |
| `public/_headers`, icons, the five unused SVGs | Keep | Not rendered (`render` writes `_headers` only when absent) |

### 5.4 Host configuration and build

| Item | Disposition | Detail |
|---|---|---|
| `lib/acorn-pos.ts` | New | `configureAcornPos({ brand: { name: 'Mallool', swCacheName: 'mallool', idbName: 'mallool-pos' }, timeZone: 'Asia/Beirut', currencies: { primary: 'usd', secondary: { code: 'lbp', label: 'LL' } }, paths: { home: '/overview', login: '/login' }, auth: { rolesSource: { table: 'profiles', idColumn: 'id', roleColumn: 'role' } }, businessDay: { mode: 'calendar' }, ports: { cost: costPort, stock: stockPort } })`. The window-lock sentence reads "Another Mallool window is open" as today |
| `package.json` | Edit | `"@acorn/pos": "file:vendor/acorn-pos-0.2.0.tgz"`; `engines.node >=22 <23`; the four module runtime deps Mallool also lists (`clsx`, `idb`, `lucide-react`, `tailwind-merge`) stay (`BottomNav` uses `cn`; harmless duplicates); `recharts` stays (unrelated; debt). Package name `app` stays (nothing depends on it) |
| `.nvmrc` | New — `22` | The CLI needs Node ≥ 22.6; Mallool pins nothing today |
| `next.config.ts` | Edit | `transpilePackages: ['@acorn/pos']`; the `PROD_REF` guards stay; the `DEV_REF` guard (dead since the hosted dev project was deleted) becomes DoubleJ's shape: development must point at `127.0.0.1` / `localhost`, production must contain `PROD_REF`. No `outputFileTracingRoot` |
| `vitest.config.ts` | Edit | `include` gains `tests/**/*.test.{ts,tsx}` (and the existing globs gain `tsx`, closing the vacuity trap the extraction plan noted); alias `server-only` → `tests/stubs/server-only.ts` |
| `tests/acorn-pos.contract.test.ts` | New | The five assertions from `@acorn/pos/testing` with `host = MalloolApp/`, `swCacheName: 'mallool'`, `shell: '/overview'`, worker name `mallool`; `assertHostMounts` reads `acorn-pos.json` |
| `wrangler.jsonc`, `open-next.config.ts`, `postcss.config.mjs`, `tsconfig.json` | Keep | Worker `mallool`, custom domain attached in the dashboard as today |
| `supabase/config.toml` | New (`supabase init`) | For the local stack only: ports 54321–54324, `site_url http://localhost:8888`, the two redirect URLs, `[db.migrations] enabled = false` (Mallool's migrations do not build from empty — the early tables exist only in `schema.sql` — so the local database is loaded by `restore-local.sh`, never by `db reset`) |
| `.env.development` | MANUAL | Local-stack URL and keys, per DoubleJ's README |

### 5.5 Scripts, backups, dev data

| Item | Disposition | Detail |
|---|---|---|
| `scripts/{backup_prod_db.sh, pgurl.sh, backup.env.example, com.mallool.dbbackup.plist, release.sh, refresh-dev.sh}` | Rewrite by `npx acorn-pos render --app-name Mallool --slug mallool --env-prefix MALLOOL --tag-prefix v --prod-ref <ref> --dev-ref 127.0.0.1 --no-bootstrap --no-reset-sql --shell /overview` | The templates were parameterised from these files, so the diff is reviewed line by line in M9. Differences expected: the env path `~/.config/mallool/backup.env`; the plist schedule (D14); `refresh-dev` targeting the local stack (§6.4); `release.sh` refusing an `-rc` `@acorn/pos` spec. Var names (`MALLOOL_DB_URL`, `MALLOOL_BACKUP_DIR`, …), the dest dir, the log path and the launchd label are unchanged |
| `~/.mallool/backup.env` → `~/.config/mallool/backup.env` | MANUAL | `mkdir -p ~/.config/mallool && mv ~/.mallool/backup.env ~/.config/mallool/backup.env && chmod 600 …`; `launchctl bootout` the old agent and `bootstrap` the re-rendered plist |
| `scripts/restore-local.sh <dump.sql.gz>` | New | Loads a `backup_prod_db.sh` dump into the local stack's Postgres (`127.0.0.1:54322`): the dump is already idempotent DDL plus data with `session_replication_role = replica`, so it restores into the fresh local database in one `psql`. Refuses any host that is not local. The rendered `refresh-dev.sh` calls it with the newest dump in the backup dir; it never contacts production itself |
| `scripts/local-user.sh` | New (from DoubleJ's) | Creates an owner in the local stack's auth when the restored `auth.users` rows cannot be used to sign in |
| `scripts/vendor-acorn-pos.sh <tgz>` | New | Copies the tarball into `vendor/`, removes older `acorn-pos-*.tgz`, sets the `file:` spec, `npm install`, `npx acorn-pos sync && npx acorn-pos mount`, `npm test`; refuses an `-rc` tarball on `development` or `main` |
| `scripts/{migrate_sheet.py, reset_live_data.py, requirements.txt}` | Keep | Historical; they target dropped tables. Debt line |
| `scripts/README.md`, `README.md` | Edit | Env section: the local stack replaces the dev project; the backup env path; the vendoring procedure; the release preflight now includes the contract test |

### 5.6 Verification, docs, debt, Grove

| Item | Disposition | Detail |
|---|---|---|
| The `pg_get_functiondef` diff against Mallool production (plan §5.1 step 1.6, never run) | MANUAL (read-only), generalised | The plan named Mallool dev; dev is gone. Marwan runs the §8.5 query and dump against production; the outputs land in a gitignored path; the Mallool session diffs them against `schema.sql` from empty (drift) and reports |
| Golden replay | New, in Mallool (`scripts/acorn-replay/`) | §8.2 |
| Schema equivalence and the mirror check | New, same harness | §8.3 |
| Production-replica checks | New, same harness + a restored dump | §8.4 |
| Rollback path | New script + rehearsal | §5.1 last rows, §8.3, §9 |
| The day-close rate-input bug live in Mallool (`Acorn/DEBT.md`) | Fixed by adoption (D8) | A Mallool hotfix before Stage 3 is Marwan's call in Mallool; not planned here |
| "Mark reviewed" control (`Acorn/DEBT.md`) | Inherited (D9) | — |
| `Acorn/DEBT.md` items "fix at Stage 3" | Closed by D8/D9; the rest unchanged | The `render`/`sync` textual-regex reads stay (Mallool's config is literal, so they work) |
| Mallool `CLAUDE.md` §"Architecture" | Rewrite the "One repo, one app, one DB" paragraph | With the extraction plan §6 text: one app, one DB; the POS is consumed from `@acorn/pos` (Grove); Mallool owns auth, deploy, branding, the bakery domain and the three ports; ESLint still guards the bakery boundaries; the module boundary is the package. Plus: how to vendor, the local stack, the backup env path, the Discord line deleted (stale) |
| Mallool `README.md`, `REVIEW-LOG.md`, `DEBT.md` | Edit | One review-log line per round; debt lines for the duplicates and the historical scripts |
| Grove `CLAUDE.md` | Edit (G8) | Status; the versioning model; "DoubleJ deploys from `main` via its release script"; the split workflow; the rule that `development` is always releasable; `docs/mallool/README.md` notes the snapshot is now behind Mallool's `CLAUDE.md` |
| `docs/mallool/*` snapshot | Keep | Unchanged; provenance README gains one line |

## 6. Module changes for Stage 3 — `@acorn/pos` 0.2.0 (Grove, `feature/stage3-module`)

1. **CLI from `node_modules`.** `bin/ts-resolve-hooks.mjs` gains a `load` hook that reads `.ts` sources and returns `stripTypeScriptTypes(source, { mode: 'strip' })` from `node:module` as `format: 'module'`, so Node's refusal to strip under `node_modules` never applies (the CLI loads only `manifest.ts` and `testing/checks.ts`, both plain `.ts`, no JSX). Test `bin/cli.nodeModules.test.ts`: `npm pack` into a temp dir, extract under `<tmp>/node_modules/@acorn/pos`, `mount` then `mount --check` in a temp host → exit 0. Bite: remove the load hook.
2. **Mount exclusions.** `acorn-pos.json` at the host root (`{ "exclude": ["<manifest module id>", …] }`) read by `mount`, `mount --check`, `sync` (no effect) and `assertHostMounts`. An excluded entry must not exist as a mount file; a host-owned file at its path is allowed and not inspected; the unknown-route scan in `checks.ts` (which walks `MODULE_OWNED_API_DIRS` and flags any `route.ts` not in the manifest's `listed` set) adds excluded entries' host paths to `listed`. `acorn-pos.json` is validated (unknown id → error). `manifest.test.ts` and the module's `routeGates.test.ts` are unaffected (they scan the package, not a host). Tests: exclude `pages/stats` with the mount file present → "excluded but mounted"; a host `route.ts` at an excluded API path → not unknown; an unknown id → error. `docs/mount-manifest.md` and `contract.md` describe L2 with exclusions.
3. **`render --no-bootstrap`** — skips the host bootstrap migration; a host with an existing `profiles` table (Mallool) must not get a second `user_role` type. Also `render` stops writing `scripts/reset-pos-data.sql` when `--no-reset-sql` is passed (small; keeps Mallool's own reset script alone).
4. **Templates.** `scripts/refresh-dev.sh`: when the dev URL's host is `127.0.0.1`/`localhost`, the `DEV_REF` guard is replaced by "must not contain `PROD_REF`, must be local", and the load goes through `restore-local.sh` from the newest dump instead of a live `pg_dump` of production (the backup already exists; one less production connection). `scripts/release.sh`: refuse when `package.json`'s `@acorn/pos` spec contains `-rc` (DoubleJ's spec is `*`, inert); the remote handling stays as it is (both repos have an `origin`). DoubleJ's `scripts/*` re-rendered in the same commit and diffed.
5. **Client helpers exported.** `getJson`, `postJson`, `patchJson`, `deleteJson`, `reqJson` and `ApiResult` from `@acorn/pos/core/client`, with the "absent `status` = never reached the server" rule in their doc comment. `docs/core-api.md` updated.
6. **Packaging and docs.** `files` += `docs`, `scripts`; `src/testing/index.ts` doc comment says five assertions; `docs/contract.md` gains "A host outside the workspace" (the `file:` spec, `transpilePackages`, the `@source` path under `node_modules`, the `server-only` stub, `.nvmrc`); `docs/releasing.md` (the level rule, the merge gate, the candidate flow, the release script); `CHANGELOG.md` with 0.1.0 (what DoubleJ runs) and 0.2.0.
7. **Scripts.** `Acorn/scripts/release-pos.sh <major|minor|patch>`: clean tree on `development`; `git fetch origin` and the two sync checks; root `npm test`/`typecheck`/`lint`; `db-proofs.sh` if `supabase/**` changed since the last `acorn-pos-v*` tag; `cd DoubleJ && npx --no-install next build`; the CHANGELOG has the section; the prompt "Mallool candidate check passed? type the rc version"; bump + commit; merge `--no-ff` into `main`; tag; `npm pack -w @acorn/pos --pack-destination Acorn/dist/` (gitignored); print the sha256; `git push origin main development <tag>`. `Acorn/scripts/pack-candidate.sh <dest>`: `npm pkg set version=<next>-rc.<short sha>`, pack, restore `package.json` (tree clean again).
8. **Grove `CLAUDE.md`** (G7) and the root `.gitignore` (`Acorn/dist/`).
9. **The Mallool session prompt** (G8, §13), committed and pushed after the 0.2.0 release so it can carry the tarball's version and sha256.

No SQL file changes; `CHECKSUMS` and `migrationsChecksum.test.ts` untouched. Review round on the branch → merge `--no-ff` → `release-pos.sh minor` → `acorn-pos-v0.2.0`.

## 7. The Mallool adoption — design notes beyond the table

**7.1 The spike before anything else (S).** In the scratchpad: `git clone` Mallool at `02f8a6d`, `npm pack` the Grove branch, install the tarball, add `transpilePackages`, the `@source`, `acorn-pos.json`, `lib/acorn-pos.ts` with zero ports and the mount; run `npx acorn-pos mount --check`, a contract test, `tsc`, `next build`, `opennextjs-cloudflare build`, `wrangler dev` + curl of `/pos` (307 to `/login`) and `/api/tabs` (401 JSON). Pass = the build chain works from `node_modules`; no "inferred workspace root" warning; the SW rendered; vitest loaded `@acorn/pos/testing`. The same spike applies Mallool's `schema.sql` at `02f8a6d` to an empty database on the Supabase Postgres 17 image (plain Docker, the module proofs' recipe) and records whether it loads clean — the harness of §8.2 depends on it, and nobody has run it from empty on that image. Written up as `docs/acorn-pos-tarball-spike-2026-09-XX.md` in Grove. The clone is deleted. Mallool's repo is untouched.

**7.2 Order of the Mallool commits** is §10; the rule is `tsc` and vitest green at every commit, and "mount + delete" in one commit so `next build` never sees two pages at one URL.

**7.3 The adoption migration** is one file, `supabase migration new acorn_pos_adoption` (a real timestamp, later than `20260915000001`): the `channel` update, the settings update, the two trigger functions and triggers, `record_handover`, the grants — in that order. Applied to production by Mallool's `release.sh` together with the four module files (`db push --dry-run` lists five).

**7.4 The handover in TypeScript** keeps the client-minted id (`handoverId` ref reused on retry) and the `$0` comp semantics (`v_posted_qty > 0` posts); the server computes unit costs through the cost port as `POST /api/sales` does today for an `orderId` payload.

**7.5 What stays duplicated, deliberately** (each a Mallool `DEBT.md` line): the auth guard and the Supabase client factories (typed differently); `lib/domain/money` (`PRICE_MAX`, `toUsd` — four bakery importers); `lib/utils.ts`'s money and calendar helpers (config-driven copies in the module); `.no-scrollbar` no longer (removed). The consolidation trigger is the module's `authedRoute` and clients becoming generic over the host's `Database` type — a module MINOR when a second host wants it.

## 8. Test-infrastructure honesty and verification

**8.1 Runs in Grove, on every commit** (vitest, Node): the module suite (37 files); DoubleJ's suite with its contract test; new: `bin/cli.nodeModules.test.ts` (bite: remove the load hook), `src/testing/exclusions.test.ts` (bites in §6.2), `manifest.test.ts` unchanged. `db-proofs.sh` is not triggered (no SQL change). The tarball spike (S) runs once and proves the build chain, not the code.

**8.2 Golden replay** — `MalloolApp/scripts/acorn-replay/run.sh`, plain Docker on the same Supabase Postgres 17 image the module proofs use (cached on this Mac), two databases:
- (a) `schema.sql` at `02f8a6d` applied to empty — "Mallool today". Its fidelity to production is what the drift check (§8.5) establishes.
- (b) `schema.sql` at `02f8a6d`, then the four module files from `node_modules/@acorn/pos/supabase/migrations`, then the adoption file.
- Fixtures: three menu sections, produced/assembled/resale products with a BOM, two customers, three demand orders (one fully open, one partly fulfilled with a missing line, one delivered). Inputs, the same psql script against both, calling the *functions each side has* (`record_sale` with `order_id` on (a), `record_handover` on (b); the rest by the same names): walk-in USD; walk-in LBP with tip at a non-round rate; a tab checkout with a discount; a split payment then the rest; reopen then re-checkout with the same id (`SALE_SUPERSEDED` expected on both); a `$0` comp handover; a partial handover then a cancel; an all-clamped handover (no-op); a custom off-menu line; an open tab on the previous day then `close_day` (refused on both); a day close with an LBP variance and a note, a re-count, a late sale after the close (stale on both), `amend_sale_date` across the close, `amend_sale_tip` on a live and on a superseded sale.
- Diff: `sales`, `sale_lines`, `ledger_entries`, `product_movements`, `order_items`, `orders.delivered_at`, `tabs`, `tab_items`, `day_closes` dumped in canonical order with ids, `created_at` and generated keys replaced by row-position labels, under a **projection** that removes exactly the D1–D13 differences: drop `channel`, `business_date`, `amended_at`, `unit_cost_usd`; compare `day_closes.closed_at` on (a) to `coalesce(amended_at, closed_at)` on (b) [D2]; `round()` LBP `amount_original` on (a) [D7]; nothing else. An empty diff is the pass. The projection file is the list of accepted deltas in executable form; adding to it needs a reason in the commit.
- Bites: change one line of `record_handover`'s clamp; drop the produced filter from the stock trigger; swap the `after update` trigger's `when` clause.

**8.3 Schema, mirror and rollback checks** — same harness: (c) the post-adoption `schema.sql` applied to empty; normalised `pg_dump --schema-only` (owner, comments and `SET` lines stripped, objects sorted) of (b) and (c) must be equal (the mirror is faithful); `select proname, count(*) from pg_proc … group by 1` shows one overload per module function; then (b) + `acorn-adoption-rollback.sql`: `pg_get_functiondef` of the 16 functions equals (a)'s, the six triggers are gone, and (a)'s input script's walk-in and handover cases run on it without error (the old app would work). Bites: drop one index from the adoption; forget one function in the rollback.

**8.4 Production-replica checks** — needs a `backup_prod_db.sh` dump restored into a fourth Docker database (MANUAL: Marwan copies the newest dump into the harness's gitignored `dumps/` dir). Before the migration files: for every `day_closes` row with `stale_at is null`, capture `day_expected(business_date)`; capture the id sets of `list_pos_sales(null, 100000)` and `list_quick_sales(null, 100000)`; count `sales where order_id is not null`. Apply the five files. After: every captured `day_expected` equals the stored `expected_usd/expected_lbp` and the fresh `day_expected` (the backfill filed every historical sale on the day it was closed under); `list_pos_sales` ids equal; `list_quick_sales` ids equal **or** differ only by rows that have `tab_id` set (D6, reported with the count); `count(channel = 'external')` equals the `order_id` count; the LBP rounding changes no closed day's `expected_lbp` by one pound or more. This is a check, not a test: a mismatch is a defect in the backfill or the projection and stops the stage.

**8.5 The drift check against production** — MANUAL, read-only, from a Mallool session with the connection string from `~/.config/mallool/backup.env`: `pg_dump --schema-only` of production into the gitignored `dumps/`, and `select proname, pg_get_functiondef(oid), count(*) over (partition by proname) from pg_proc where pronamespace = 'public'::regnamespace and proname in (<the 16 + the bakery functions the adoption touches>)`. The Mallool session normalises and diffs against (a). Expected: empty, or only the `\restrict` markers. Any difference is either a repo-side fix (the mirror was wrong) or a production-side surprise, and either way it is resolved before M7. This is the step plan §5.1 1.6 named and nobody ran; it is now the gate for the adoption migration.

**8.6 Mallool's own suite** after the adoption: 13 bakery files, the rewritten `routeGates`, `boundaries`, `client` tests, the new `acorn-ports.test.ts` (the stock port returns only produced products — bite: drop the filter; the cost port's `unitCost` equals `productUnitCost` for a BOM product — bite: return 0), `handover.test.ts` (schema refuses a missing `orderId`; the route maps `ORDER_CANCELLED` to 409 — bite: map to 500), and `tests/acorn-pos.contract.test.ts` (bites per `mount-manifest.md`: delete a mount file, edit a synced byte, edit `public/sw.js`, drop `sw.js` from the matcher, rename the Worker). `next build` and `opennextjs-cloudflare build` at M6 and at the end.

**8.7 Manual, with credentials**: the dev smoke on the production replica in Chrome (the local stack, `npm run dev` on 8888): a walk-in, a tab with served counts, a split payment, a reopen, a demand handover from `/demand/[id]` (the order shows fulfilled, stock drawn), the oversell warning on a produced product, a day close with an LBP variance, a re-count, the owner review, history grouping, `/overview` and `/stats` totals equal to yesterday's replica numbers; the outbox with the dev server stopped. The production smoke after the release: the same, short, on the till, in Marwan's session.

**8.8 No automated check, stated plainly**: the service worker on an installed till (only the byte diff in M6 says whether it even changes); PWA identity (`manifest.json` unchanged, so no reinstall is expected — not proven); the Worker running transpiled `node_modules` TypeScript in production (the spike covers `wrangler dev`, not the deployed runtime); PostgREST's schema-cache pickup of the replaced list functions right after `db push` (the release re-verifies with a dry-run; a stale cache would 404 the first history load for seconds); the auth email flows (untouched); UI rendering (no DOM test infra — the smoke is the check).

**Cannot be proven before touching Mallool's project**: that production's schema equals `schema.sql` (§8.5 is the first time anyone looks); that production's data has no row the backfill mis-files (§8.4 is the first time anyone looks, on a replica); the behaviour of the installed tills.

## 9. Manual steps — Marwan's

| When | Step |
|---|---|
| Before G0 | Confirm which Grove commit the live DoubleJ Worker was built from (`npx wrangler deployments list` in `DoubleJ/`, against `git log`). If it is `development`'s head, G0 tags it; if the round-3 fixes are not deployed, run `npm run release -- patch` in `DoubleJ/` after G4 lands instead |
| G0 | Nothing manual: the remote exists (`origin` = `MarwanT/grove`, empty); G0 pushes `development`, `main` and the tags. Confirm on GitHub that `main` is the default branch afterwards (a repository setting, not a git one) |
| After G8 | Open a Mallool session with `--add-dir /Users/marwantutunji/Workspace/Client/Marwan/Grove` and paste `docs/PROMPT-mallool-stage3-2026-09-XX.md` |
| Before M1 | Copy the newest `mallool_prod_*.sql.gz` into `MalloolApp/scripts/acorn-replay/dumps/` (gitignored) for §8.4 |
| Before M7 | Run the §8.5 dump and query against production (read-only) into `dumps/`; the schema dump command and the query are in the harness README |
| Before M10 | `.env.development` → the local stack's URL and keys; move `~/.mallool/backup.env` to `~/.config/mallool/backup.env`; `launchctl bootout` / `bootstrap` the re-rendered plist |
| M10 | The dev smoke (§8.7), with your credentials |
| Release | At a closed hour: `npm run release -- minor` in `MalloolApp/` (it dumps production, pushes the five files, merges, tags `v0.3.0`, deploys, pushes); then the production smoke on the till; keep the rollback commands from §5.1 and the release script's output at hand. Approval gates: this plan; the 0.2.0 module release; the Mallool merge; the release itself |
| Sign-off | The D1–D15 list in §4 |

## 10. Commit-by-commit sequence

**Grove — `docs/stage3-plan`**: this document; merge `--no-ff`.

**Grove — G0 (on `development`, then `main`)**: create `main` at `development`'s head; tag `acorn-pos-v0.1.0` and `doublej-v0.1.0` with messages naming the deployed state (or defer `doublej-v0.1.0` to the scripted release per §9); `git push -u origin development main` and `git push origin --tags`. `CLAUDE.md` status line. From here every feature branch is pushed when its review round starts, and every merge into `development` is pushed.

**Grove — `feature/stage3-module`** (tsc, vitest, lint green at every commit; times rough):

| # | Commit | Check | Time |
|---|---|---|---|
| S | Tarball spike in the scratchpad; write-up `docs/acorn-pos-tarball-spike-2026-09-XX.md` | §7.1 pass criteria | 2 h |
| G1 | CLI: the `load` hook strips types; `cli.nodeModules.test.ts` | bite | 2 h |
| G2 | Mount exclusions (`acorn-pos.json`) in CLI, `assertHostMounts`, docs; tests | bites | 3 h |
| G3 | `render --no-bootstrap`, `--no-reset-sql`; templates: `refresh-dev.sh` local target + `restore-local.sh` template, `release.sh` no-remote and `-rc` refusal; DoubleJ `scripts/*` re-rendered and diffed | DoubleJ contract test; `bash -n` on every script; a dry-run of DoubleJ's release | 3 h |
| G4 | Export the request helpers; `core-api.md` | vitest | 1 h |
| G5 | `files` += docs, scripts; testing doc comment; `contract.md` "A host outside the workspace"; `docs/releasing.md`; `CHANGELOG.md` | `npm pack --dry-run -w @acorn/pos` lists docs and scripts | 2 h |
| G6 | `Acorn/scripts/release-pos.sh`, `pack-candidate.sh`; `.gitignore` | `--dry-run`; a candidate packed and unpacked | 2 h |
| G7 | `CLAUDE.md` (Grove): status, versioning, workflow, the remote | — | 1 h |
| R | Push the branch; review round; `REVIEW-LOG.md` lines; merge `--no-ff` into `development`; push; `release-pos.sh minor` → `acorn-pos-v0.2.0` (pushes `main`, `development`, the tag); the tarball in `Acorn/dist/` | | half a day |
| G8 | `docs/PROMPT-mallool-stage3-2026-09-XX.md` (§13) on `docs/mallool-prompt`, merged `--no-ff` into `development`, pushed. **Grove's part of the stage is done here**; the Mallool part starts when Marwan pastes it | the prompt names the tarball by version and sha256, and every path it cites exists | 2 h |

**Mallool — `feature/acorn-pos`** (from a Mallool session; tsc and vitest green at every commit):

| # | Commit | Check | Time |
|---|---|---|---|
| M1 | Vendor 0.2.0: `vendor/`, `package.json`, lockfile, `.nvmrc`, `transpilePackages`, the local-host guard, `@source` + styles import, `acorn-pos.json`, vitest stub alias, `scripts/vendor-acorn-pos.sh` | `npm test` (unchanged suite), `next build` | 2 h |
| M2 | `lib/acorn-pos.ts`, `lib/acorn-ports.ts` + `acorn-ports.test.ts` | bites | 3 h |
| M3 | Mount the 22 files; delete Mallool's 22 + their components; `app/layout.tsx` provider; middleware from the helper; delete the five provider components; `globals.css` | `npx acorn-pos mount --check`; `next build`; the redirect pages still 307 | 3 h |
| M4 | Handover: `lib/domain/orders/handover.ts`, `api/demand/[id]/handover`, `DemandDetailClient`, `lib/api/client.ts` rewrite, `/stats` and `/overview` imports; tests | bites | 4 h |
| M5 | Delete `lib/domain/{tabs,ledger}`, `lib/features/pos`, `oversell`, `menuGroups`, `menuPalette` and their tests (`lib/domain/money` stays: four bakery importers); rewrite `eslint.config.mjs`, `boundaries.test.ts`, `routeGates.test.ts` | `grep -rn "lib/features/pos\|lib/domain/tabs\|lib/domain/ledger" app lib components` empty; bites | 3 h |
| M6 | `npx acorn-pos sync`; the `sw.js` byte diff recorded in the commit message (D15 decision); `tests/acorn-pos.contract.test.ts`; vitest include | the five bites; `next build`; `opennextjs-cloudflare build` | 2 h |
| M7 | Adoption migration; `schema.sql` mirror section; `scripts/acorn-adoption-rollback.sql` — only after §8.5 came back clean | the harness (M8) | 4 h |
| M8 | `scripts/acorn-replay/` harness (run, fixtures, inputs, projection, README); results in the commit message; the replica checks run on the dump | §8.2–8.4 green; bites | 1 day |
| M9 | `acorn-pos render …` scripts, diffed; `restore-local.sh`, `local-user.sh`; delete the rendered reset SQL; `supabase/config.toml` | `bash -n`; `npm run refresh-dev` restores into the local stack | 3 h |
| M10 | (no commit) local stack up, replica restored, dev smoke (§8.7); findings become fixes or debt | — | half a day |
| M11 | `CLAUDE.md`, `README.md`, `scripts/README.md`, `DEBT.md` lines, `REVIEW-LOG.md` | — | 2 h |
| R | Review round(s); merge `--no-ff` into `development` | | half a day |
| Rel | After the DoubleJ soak (two weeks on `doublej-v0.1.0`): `npm run release -- minor` → `v0.3.0`; production smoke; §4 signed | | the release hour |

Roughly 2 days in Grove and 4–5 days in Mallool plus the release.

## 11. Challenge points — the judgment calls

| Call | Alternative | Recommendation | Cost |
|---|---|---|---|
| C1 Tarball, not workspace | Mallool joins Grove | Tarball | A binary per version in Mallool's history; a pack step; in exchange independent pins and the read-only rule kept |
| C2 The level rule replaces 0.x semver semantics | Follow semver strictly (0.x minor = breaking) | Level rule in `releasing.md`, level named in every CHANGELOG section | A house rule to remember; in exchange a host reads the action, not the number |
| C3 `development` must be always-releasable (both hosts green before a module merge) | Long-lived integration branches per host | The gate | A Mallool candidate check per module change, done by hand; in exchange DoubleJ can release any day |
| C4 DoubleJ tagged and moved to `main` now, before any Mallool work | Keep deploying from `development` until Mallool ships | Now | Half an hour and a deploy-state check; in exchange the soak clock starts and the leak Q3 fears is closed |
| C5 Mallool keeps its own auth guard, Supabase clients and `utils.ts` | Re-export the module's from those files | Keep | Two copies of the guard (debt); in exchange zero diff in 27 bakery routes and no type collision |
| C6 Mount exclusions as `acorn-pos.json` | Keep the manifest strict; Mallool moves its products routes to `/api/catalog/…` | The file | A module MINOR; in exchange Mallool's routes stay where they are ("same routes") and the exclusion is visible and tested |
| C7 Re-render Mallool's scripts from the templates (the env path and the plist schedule change) | Keep Mallool's scripts by hand | Re-render | Two host-visible changes (D14) and a line-by-line diff review; in exchange one template for both hosts, which is the point of the templates |
| C8 `refresh-dev` restores the newest backup instead of dumping production live | Keep the live `pg_dump` from production | Backup | The replica is up to a day old; in exchange one fewer production connection in a dev script |
| C9 The handover route is `POST /api/demand/[id]/handover` | `POST /api/handovers` (the extraction plan's sketch) | Demand namespace | None functionally; naming consistency with `api.demand.*` |
| C10 Historical LBP rows are not rounded | Backfill `round(amount_original)` | Not rounded | Fractional tails remain in old rows; in exchange attested history is not rewritten, and the read-side rounding is proven harmless on the replica |
| C11 The replay compares under an explicit projection | Demand a literally empty diff | Projection | The projection could hide a real difference if it were widened carelessly; mitigated by keeping it to the D-list and reviewing additions |
| C12 The drift check is against production, read-only, by Marwan | Skip it and trust `schema.sql` | Run it | Ten minutes of Marwan's time; it is the only evidence that (a) is production |
| C13 Rollback = restore old function bodies, keep the columns nullable | Restore the pre-release dump | Script first, dump last | The script must be maintained with the adoption file and is rehearsed in the harness; the dump loses every sale since the release |
| C14 Push to `origin` at G0 and from every release script; feature branches pushed at review time | Push only at releases | Push early | Unfinished branches are visible on GitHub (private repository); in exchange the module, DoubleJ and the docs stop existing on one Mac only, and the release preflight's sync checks mean something |
| C15 The four legacy redirect pages stay as pages | Move to `legacyRedirects` | Stay | Four one-line files; identical status codes |

## 12. Open questions

1. D1–D15: sign off, or name the ones to revert for Mallool (each becomes a module mode/flag before G1).
2. The launchd schedule (D14): daily 04:00 from the template, or keep Mallool's Fri/Sat/Sun 23:00 (then a template parameter is added in G3)?
3. The soak length: two weeks on `doublej-v0.1.0` as §5.3 says, or shorter given the production smoke already ran?
4. The handover route name (C9).

## 13. The Mallool session prompt — `docs/PROMPT-mallool-stage3-2026-09-XX.md`

Written at G8, after `acorn-pos-v0.2.0` exists, in the shape of `docs/PROMPT-acorn-pos-extraction-2026-09-08.md`. It is pasted verbatim into a Mallool session started with `--add-dir …/Grove`. Its sections:

1. **Who and where.** The session works in `/Users/marwantutunji/Workspace/Client/Mallool`; Grove is added read-only for its docs and the tarball; Mallool's own `CLAUDE.md` conventions apply (backup before any DB change, `--no-ff`, review rounds, `DEBT.md`); the Grove session never edits Mallool and the Mallool session never edits Grove; the rule that no production database is contacted except by the named read-only steps and by `release.sh`.
2. **What exists.** The module at `acorn-pos-v0.2.0`: the tarball path under `Grove/Acorn/dist/`, its sha256, the CHANGELOG's 0.2.0 section, the level rule (`docs/releasing.md`), the contract docs to read (`Acorn/packages/pos/docs/*.md`), the spike write-up, and this plan by path.
3. **The acceptance criterion and the accepted deltas** (§4 as signed off, with any reversions Marwan chose).
4. **The M-sequence** (§10) with each commit's check, in order, and the rule "tsc and vitest green at every commit; mount and delete in one commit".
5. **The designs the commits implement**: the config (§5.4 `lib/acorn-pos.ts`), the ports (§5.2), the handover route and wrapper (§5.1, §7.4), the adoption migration order and its `schema.sql` mirror section (§7.3), the rollback script (§5.1), the mount exclusions file (§5.3), the script re-render command and the expected diff (§5.5), the local stack (`config.toml`, `restore-local.sh`, `local-user.sh`).
6. **The harness** (§8.2–8.4) as a specification: image, the four databases, fixtures, the input list, the projection as an explicit list, the bites, and the replica checks with their pass conditions.
7. **The manual steps and gates** (§9): the dump into `dumps/`, the read-only drift check before M7 with its exact `pg_dump` and `pg_proc` commands, the env moves before M10, the dev smoke list, the release command, the rollback commands, the production smoke, the sign-off list.
8. **Reporting back.** What the Mallool session writes into Grove's next session: the review-log lines, the `sw.js` diff decision (D15), the replica-check numbers, the release tag and date, and any module change request (which goes back through §3.3's loop as a candidate tarball).

The prompt cites files by path and never copies Mallool's project refs or connection strings into Grove.

## Addendum — answers to the open questions (2026-09-26)

| # | Question | Marwan's answer | Effect on the plan |
|---|---|---|---|
| — | The live DoubleJ Worker's build | `development`'s head (`14506d6`) | G0 tags that commit as `doublej-v0.1.0` and `acorn-pos-v0.1.0`; no DoubleJ release is needed first |
| 1 | The fifteen visible deltas (§4) | All fifteen accepted | No module mode or flag is added; the replay projection (§8.2) stays as designed |
| 2 | The backup schedule (D14) | Daily at 04:00 | The template's plist as is; no schedule parameter in G3 |
| 3 | The soak length | **The two-week rule is removed.** DoubleJ has been in real daily service since 2026-09-15 and is doing well | Mallool's `v0.3.0` releases as soon as its own verification (§8) is green; the "Rel" row of §10 no longer waits on a date |
| 4 | The handover route name (C9) | Not raised; the recommendation stands | `POST /api/demand/[id]/handover` |

Execution starts with G0 on Marwan's go.

**Deviations recorded during the Grove slice (2026-09-26).** §6.4's `refresh-dev.sh` template
change and the `restore-local.sh` template are not made, and C8 is reversed: the template's
guard already accepts a local target when rendered with `--dev-ref 127.0.0.1` (DoubleJ runs that
way), and the live data-only dump of production stays the refresh source. The §5.5 render
command for Mallool therefore carries `--dev-ref 127.0.0.1`; `restore-local.sh` becomes a
Mallool-side loader of `schema.sql` into the empty local stack (M9), not a template. The spike
added two keys to `acorn-pos.json` beyond `exclude` (`swShell`, `preBaselineMigrations`) and the
CLI's Node floor is 22.13, not 22.6 (`stripTypeScriptTypes`).

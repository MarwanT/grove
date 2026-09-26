# Prompt — Stage 3 in Mallool: adopt `@acorn/pos` 0.2.0 (2026-09-26)

Paste this into a session started as
`cd /Users/marwantutunji/Workspace/Client/Mallool && claude --add-dir /Users/marwantutunji/Workspace/Client/Marwan/Grove`
(the flag is needed only until §0 makes the access permanent). Written at the end of Grove's
part of Stage 3 (plan `Grove/docs/acorn-pos-stage3-plan-2026-09-15.md`, §13). Grove is done:
the module is released; nothing in Grove changes during this work unless this session sends a
change request back (§8 below).

**This prompt asks for a plan first, not for execution.** The Grove plan is the recommended
path and the evidence behind it; this session investigates Mallool itself, is free to find a
better way to integrate, and writes its own plan (§4) for Marwan's approval before any code,
commit or database change.

## 0. First commit: permanent read access to Grove

Before anything else, on the feature branch, make Grove readable from every Mallool session
without the flag, the mirror of what Grove does for Mallool:

- `.claude/settings.json` in the Mallool repo root, committed:
  `{ "permissions": { "additionalDirectories": ["/Users/marwantutunji/Workspace/Client/Marwan/Grove"] } }`
  (absolute path; the setting grants file access only, not Grove's agents or skills — Mallool has
  its own). Mallool's `.gitignore` ignores `.claude/` wholesale today; narrow it to
  `.claude/settings.local.json` and `.claude/worktrees/` as Grove does, and commit
  `.claude/agents/` with it if they are not already tracked.
- One line in Mallool's `CLAUDE.md` working conventions: "Grove
  (`/Users/marwantutunji/Workspace/Client/Marwan/Grove`) is readable from every session
  (`.claude/settings.json`); it is read-only from here — never edit, commit or run anything
  that writes there. The module's docs live at `Acorn/packages/pos/docs/`."
  The setting grants write access too; this sentence is what makes it read-only.

---

## 1. Who and where

You are working in **Mallool** (`/Users/marwantutunji/Workspace/Client/Mallool`, app in `MalloolApp/`),
the artisan bakery app in production at `https://acorn.mallool.com`. Mallool's own `CLAUDE.md`
applies: back up before ANY database change, small imperative commits, `--no-ff` merges, review
rounds logged in `REVIEW-LOG.md` (`Round N | what | major: X | medium: Y | minor: Z`, reported
verbatim, never advising when to stop), out-of-scope observations one line each in `DEBT.md`,
INVESTIGATE → PLAN → approval → IMPLEMENT, never push without being asked.

**Grove** (`/Users/marwantutunji/Workspace/Client/Marwan/Grove`) is added **read-only**: read its
docs, copy the tarball from it, never edit, commit or run anything that writes there. The
module's docs are the contract you are held to: `Grove/Acorn/packages/pos/docs/{contract,
mount-manifest,migrations,invariants,core-api,releasing}.md`. The Grove session never edits
Mallool; this session never edits Grove. A module change you need goes back through §8.

**Databases.** Mallool production is contacted only by: the two read-only steps in §7 (a
schema dump and a catalog query, run by Marwan), the existing nightly backup, and
`scripts/release.sh` at the release. Nothing else, ever. Development runs on the local Supabase
CLI stack (Docker) and on plain Docker containers for the harness.

**Marwan** makes the architectural calls; present options with trade-offs, push back, and treat a
reaffirmed decision as decided. The plan below is approved; deviations are reported, not
assumed.

## 2. What exists

- **The module**: `@acorn/pos` 0.2.0, tag `acorn-pos-v0.2.0` in Grove (commit `4cff574`).
  Tarball: `/Users/marwantutunji/Workspace/Client/Marwan/Grove/Acorn/dist/acorn-pos-0.2.0.tgz`,
  sha256 `40c979513c5956d4c54f509722bfe6fddbeda57373f25d21194c8d04dba4c94c`. If the file is
  missing, `git -C <Grove> checkout acorn-pos-v0.2.0 && npm pack -w @acorn/pos --pack-destination
  <dir>` reproduces it byte for byte. What 0.2.0 added for Mallool: `Acorn/packages/pos/CHANGELOG.md`.
- **The level rule, the merge gate and the candidate flow**: `Acorn/packages/pos/docs/releasing.md`.
- **The spike** that proved the build chain and the SQL convergence on a clone of Mallool at
  `02f8a6d`: `Grove/docs/acorn-pos-tarball-spike-2026-09-26.md`. Read it first: it names the
  exact host wiring that worked, and the three findings that became `acorn-pos.json`.
- **The plan**: `Grove/docs/acorn-pos-stage3-plan-2026-09-15.md` — §4 the accepted deltas, §5 the
  disposition of every Mallool item, §7 the adoption design, §8 verification, §9 Marwan's
  manual steps, §10 the commit sequence (the M rows), and the addendum with the decisions of
  2026-09-26 and the recorded deviations. This prompt summarises; the plan is authoritative.
- **DoubleJ** (`Grove/DoubleJ/`) is the reference host: its `lib/acorn-pos.ts`, `middleware.ts`,
  `app/layout.tsx`, `tests/acorn-pos.contract.test.ts`, `tests/stubs/server-only.ts`,
  `vitest.config.ts`, `next.config.ts` and `scripts/` show every host file in its working form.
- **Mallool today**: HEAD `02f8a6d` = `v0.2.0`, `main` = `development` = `origin`. Facts the plan
  relies on, all verified read-only in September: `supabase/schema.sql` is a maintained mirror
  and loads from empty on the proofs' Postgres image; the 68 migrations do not build from
  empty (the early tables exist only in the mirror); no `channel`/`business_date` columns; no
  explicit table grants to `service_role`; `amount_original` holds float artefacts;
  `manifest.json` `id` is `/pos/tables` and is frozen; the service worker is `mallool-v4` and the
  module's template renders it byte-identical (outside comments) with the shell `/pos`;
  IndexedDB is `mallool-pos` at version 3 on both sides.

## 3. The acceptance criterion and the accepted deltas

Mallool behaves identically after the adoption — same routes, same UI, same database rows for
the same actions, same offline behaviour on the installed tills — **except the fifteen deltas
D1–D15 in plan §4, all accepted by Marwan on 2026-09-26**, with the backup schedule daily at
04:00 (D14). No soak gate: the release goes out as soon as §6 is green. The handover route is
`POST /api/demand/[id]/handover`.

## 4. Plan first — then the sequence

**Step one is a plan, in plan mode**, saved as `docs/acorn-pos-adoption-plan-<date>.md` in
Mallool and approved by Marwan before execution: INVESTIGATE → PLAN → approval → IMPLEMENT,
Mallool's own convention. Investigate Mallool as it is today (read every file the disposition
in Grove plan §5 names, and whatever else the adoption touches), then decide the integration
path yourself. The Grove plan's M-sequence below is the recommended path with the evidence
behind it, not an order: where you find a better way — a different route for the handover, a
different split of what is kept and what is deleted, a cleaner harness, a safer release order —
propose it, with the alternative, the reason and the cost, in the plan's challenge points.
Where you agree, say so and reuse the design by reference. The plan carries Mallool's
conventions for plans: a full disposition table (every item a row, deferrals included), the
challenge points self-audit, test-infrastructure honesty (each test's bite-check; what cannot
be proven before touching production), Marwan's manual steps, and a commit-by-commit
sequence. Two things are not up for redesign because they were decided with Marwan: the
acceptance criterion with its fifteen deltas (§3), and the module's contract (`docs/contract.md`
and `docs/invariants.md`) — a change there is a module change (§8), not a Mallool workaround.

**The recommended sequence** — branch `feature/acorn-pos` off `development`; `tsc` and vitest
green at every commit; mount and delete in one commit so `next build` never sees two pages at
one URL. Grove plan §10, the M rows, with the deviations of the addendum applied (M0 is §0
above):

| # | Commit | Check |
|---|---|---|
| M1 | Vendor 0.2.0: `scripts/vendor-acorn-pos.sh` (copies the tarball to `vendor/`, removes older ones, sets `"@acorn/pos": "file:vendor/acorn-pos-0.2.0.tgz"`, `npm install`, `npx acorn-pos sync && mount`, `npm test`; refuses an `-rc` tarball on `development`/`main`); `.nvmrc` = `22` (the CLI needs ≥ 22.13); `next.config.ts` gains `transpilePackages: ['@acorn/pos']` and DoubleJ's local-host guard in place of the dead `DEV_REF` guard; `app/globals.css` gains `@import "@acorn/pos/styles.css"; @source "../node_modules/@acorn/pos/src";` and loses `.no-scrollbar`; `acorn-pos.json` = the example in `docs/mount-manifest.md` (the seven exclusions, `swShell: "/pos"`, `preBaselineMigrations: "allow"`); `vitest.config.ts` include gains `tests/**/*.test.{ts,tsx}` (and `tsx` on the existing globs) plus the `server-only` alias stub | `npm test` unchanged, `next build` |
| M2 | `lib/acorn-pos.ts` (plan §5.4: brand `Mallool`/`mallool`/`mallool-pos`, `Asia/Beirut`, both currencies with label `LL`, home `/overview`, login `/login`, `profiles` roles, `calendar` mode, the two ports) and `lib/acorn-ports.ts` (plan §5.2: `costPort` wraps `loadCostContext` + `productUnitCost`; `stockPort` composes `onHandMap` + `demandByProduct` and returns only `cost_class = 'produced'` products) + `lib/acorn-ports.test.ts` | bites: drop the produced filter; return 0 from the cost port |
| M3 | `npx acorn-pos mount` (22 files); delete Mallool's copies listed in plan §5.3 (the `(pos)/pos/*` POS components, `(pos)/pos/history`, `(pos)/pos/tables/*` except the four redirect pages, the whole `(finance)/` group, `(protected)/settings/menu-sections/*`, the 17 route files); `app/layout.tsx` wraps `<AcornPosProviders config={acornPos.clientConfig}>` in place of the four providers; `middleware.ts` = `createAuthMiddleware({ loginPath: '/login', homePath: '/overview', legacyRedirects: { '/today': '/overview' } })` + the literal matcher; delete `components/{OutboxProvider,TabSyncProvider,SyncBanners,useEngineState,RegisterSW}.tsx` | `npx acorn-pos mount --check` (22 mounted, 7 excluded); `next build`; the four redirect pages still 307 |
| M4 | Handover: `lib/domain/orders/handover.ts` (schema `{ id, currency, usdLbpRate?, lines }`, unit costs from the cost port, calls `record_handover`; maps `ORDER_NOT_FOUND` → 404, `ORDER_CANCELLED`/`ORDER_DELIVERED`/`SALE_SUPERSEDED` → 409), `app/api/demand/[id]/handover/route.ts`, `DemandDetailClient` → `api.demand.handover(order.id, …)` keeping the client-minted id and its retry reuse; `lib/api/client.ts` rewritten as `{ ...acornApi, demand: { …, handover }, … }` on the module's exported `getJson`/`postJson`/`patchJson`/`deleteJson`; `/stats` and `/overview` import `salesRevenueAndCogs`, `topProductsByRevenue`, `listPosSales`, `getDayClose` from `@acorn/pos/core/ledger`; tests | bites: a missing `orderId` accepted; `ORDER_CANCELLED` mapped to 500 |
| M5 | Delete `lib/domain/{tabs,ledger}`, `lib/features/pos`, `oversell`, `menuGroups`, `menuPalette` and their tests. **Keep `lib/domain/money`** (four bakery importers of `PRICE_MAX`), `lib/utils.ts`, `lib/api/handlers.ts`, `lib/auth/*`, `lib/supabase-*.ts`, `lib/types.ts` (plan §5.2). Rewrite `eslint.config.mjs` (`FEATURES` loses `pos`; mind the flat-config replace-not-merge hazard the file documents), `lib/boundaries.test.ts` (fixture `lib/domain/orders/lines.ts`), `lib/auth/routeGates.test.ts` (skip files whose bytes equal `mountFileSource(entry)` for a manifest entry; classify the bakery routes as today) | `grep -rn "lib/features/pos\|lib/domain/tabs\|lib/domain/ledger" app lib components` empty; bites |
| M6 | `npx acorn-pos sync`; diff `public/sw.js` against `02f8a6d` outside comments and record the result in the commit message (expected identical → no cache bump, D15); `tests/acorn-pos.contract.test.ts` = DoubleJ's with `swCacheName: 'mallool'` and no `shell` (it reads `swShell`), Worker name `mallool` | the five assertions and their bites (`docs/mount-manifest.md`); `next build`; `opennextjs-cloudflare build` |
| M7 | **Only after §7's drift check came back clean.** `supabase migration new acorn_pos_adoption` (a real timestamp, later than `20260915000001`): `update sales set channel = 'external' where order_id is not null`; `update acorn_pos_settings set time_zone = 'Asia/Beirut', business_day_mode = 'calendar' where id = 1`; the two host trigger functions and triggers (`mallool_sale_lines_draw_stock` after insert on `sale_lines`; `mallool_sales_reopen_restock` after update of `superseded_at` on `sales`; plan §5.1 for the exact bodies, which must reproduce today's `product_movements` rows including the `'reopen reversal of sale <id>'` note); `record_handover(p_sale jsonb, p_lines jsonb) returns uuid` per plan §5.1 (lock order `orders → order_items → settings → sales`; the replay verdict through `acorn_pos_sale_replay_verdict`; the `ORDER_*` verdicts; the clamp; zero posted quantity returns without inserting; `channel = 'external'`, `amount_original = round(posted × rate)` when LBP; then `fulfilled_qty`, `delivered_at`, `sales.order_id`, the `'handover'` movements); the revoke/grant pairs. Append the "Stage 3 adoption" section to `supabase/schema.sql` (the four module files and the adoption file verbatim, headed as canonical-in-the-package). Write `scripts/acorn-adoption-rollback.sql` per plan §5.1 (the 16 bodies from `schema.sql` at `02f8a6d`, the two list functions dropped first; drop the two stamp triggers, the two host triggers and `record_handover`; drop NOT NULL on the three `business_date` columns; keep everything else) | the harness (M8) |
| M8 | `scripts/acorn-replay/` per plan §8.2–8.4: `run.sh` on `public.ecr.aws/supabase/postgres:17.6.1.121` with plain `docker run` (the module's `scripts/db-proofs.sh` in the tarball shows the recipe; use a port DoubleJ's stack does not: 54321–54324 are taken); databases (a) `schema.sql@02f8a6d` from empty, (b) the same + the four module files from `node_modules/@acorn/pos/supabase/migrations` + the adoption file, (c) the new `schema.sql` from empty; `fixtures.sql`; `inputs.sql` (the list in §8.2, calling `record_sale` with `order_id` on (a) and `record_handover` on (b)); `normalize.sql` with the projection that removes exactly D1–D13 (`projection.md` lists them); the diff empty; (b) = (c) schema-equal; one overload per function; (b) + rollback → the 16 bodies equal (a)'s and (a)'s inputs run; the replica checks (§8.4) on a fourth database loaded with the production data Marwan provides (§7). Results in the commit message | bites: one line of the clamp; the produced filter; the `when` clause; an index; a forgotten function in the rollback |
| M9 | `npx acorn-pos render --app-name Mallool --slug mallool --env-prefix MALLOOL --tag-prefix v --prod-ref <Mallool's ref> --dev-ref 127.0.0.1 --no-bootstrap --no-reset-sql --shell /overview`; diff every rendered script against the previous line by line (expected: the backup env path `~/.config/mallool/backup.env`, the plist schedule daily 04:00, the `-rc` guard in `release.sh`; var names, dest dir, log path and label unchanged); `scripts/local-user.sh` arrives rendered; `scripts/restore-local.sh` = load `schema.sql` into the empty local stack (`supabase init` → `supabase/config.toml` with `site_url http://localhost:8888`, the two redirect URLs, `[db.migrations] enabled = false`); `refresh-dev.sh` (rendered) then loads production's public data into it | `bash -n`; `npm run refresh-dev` fills the local stack |
| M10 | No commit: the local stack up, the replica restored, Marwan's dev smoke (plan §8.7); findings become fixes or debt lines |
| M11 | `CLAUDE.md` (the "One repo, one app, one DB" paragraph becomes plan §5.6's text; the vendoring procedure; the local stack; the backup env path; delete the stale Discord line), `README.md`, `scripts/README.md`, `DEBT.md` (the duplicates: the auth guard and client factories, `lib/domain/money`, `lib/utils.ts`; `products.unit_cost_usd` unused; `recharts`; the historical Python scripts; the rendered reset script skipped), `REVIEW-LOG.md` |
| R | Review round(s) (`major: X | medium: Y | minor: Z`); merge `--no-ff` into `development` |
| Rel | `npm run release -- minor` → `v0.3.0` at a closed hour (it dumps production, pushes the five migration files, merges, tags, deploys, pushes); the production smoke; the rollback commands at hand |

## 5. The designs, by reference

Everything a commit implements is specified in the Grove plan; start from these, and where you
deviate, the plan you write says why:
- the config and the ports — §5.2, §5.4;
- the handover route and the SQL wrapper — §5.1 (`record_handover` row), §5.2, §7.4;
- the adoption migration's order and the `schema.sql` mirror — §7.3, §5.1;
- the rollback — §5.1 (last rows), §8.3; the order of a rollback is SQL first, then the app
  (`wrangler rollback` or a redeploy of `v0.2.0`), at a closed hour, and the pre-release dump
  is the last resort;
- the mount exclusions — §5.3 and `docs/mount-manifest.md`;
- what is deleted, kept, or kept duplicated — §5.2, §5.3, §7.5;
- the scripts and the local stack — §5.5 with the addendum (`--dev-ref 127.0.0.1`; the live
  data-only dump stays the refresh source; `restore-local.sh` loads `schema.sql`).

## 6. Done criterion

Mallool `npm test` green with the contract test in it; `next build` and
`opennextjs-cloudflare build` green; the harness green (empty replay diff under the
projection, mirror equal, rollback equal, replica checks equal); the drift check against
production showed no unexplained difference; the dev smoke on the replica passed;
`release.sh` ran the backup, the push and the deploy; the production smoke passed.

## 7. Marwan's manual steps and gates

| When | Step |
|---|---|
| Before M8 | A data-only dump of production's public schema for the replica checks, into the gitignored `scripts/acorn-replay/dumps/` (the rendered `refresh-dev.sh` shows the exact `pg_dump` flags; read-only) |
| Before M7 | The drift check (plan §8.5), read-only, from this session with the connection string in `~/.config/mallool/backup.env`: `pg_dump --schema-only` of production into `dumps/`, plus `select proname, count(*) over (partition by proname), pg_get_functiondef(oid) from pg_proc where pronamespace = 'public'::regnamespace order by 1` — this session normalises and diffs against (a). Expected: empty. Any difference is resolved before M7 |
| Before M10 | `.env.development` → the local stack's URL and keys (DoubleJ's README shows the layout); `mkdir -p ~/.config/mallool && mv ~/.mallool/backup.env ~/.config/mallool/backup.env && chmod 600 …`; `launchctl bootout` the old backup agent and `bootstrap` the re-rendered plist |
| M10 | The dev smoke with his credentials: a walk-in, a tab with served counts, a split payment, a reopen, a demand handover from `/demand/[id]` (order fulfilled, stock drawn), the oversell warning on a produced product, a day close with an LBP variance, a re-count, the owner review, history grouping, `/overview` and `/stats` totals equal to the replica's, the outbox with the dev server stopped |
| Gates | approval of the Mallool plan (§4) before any code; approval of any later deviation; the merge into `development`; the release |
| Release | `npm run release -- minor` in `MalloolApp/` at a closed hour; then the production smoke on the till; then sign-off of D1–D15 as observed |

## 8. Reporting back, and a module change

At the end (or when blocked), write a short report for the next Grove session as a dated file
in Mallool's `docs/` (Grove is read-only): the review-log lines, the `sw.js` diff decision
(D15), the replica-check numbers, the release tag and date, and any debt that concerns the
module.

If the module itself needs a change (a bug, a missing export, a contract gap): do not work
around it in Mallool. State it precisely (file, behaviour, the test that would pin it) in that
report; the Grove session makes the change on a feature branch, runs its gate, and packs a
candidate with `Acorn/scripts/pack-candidate.sh`; this session vendors the `-rc` tarball on
`feature/acorn-pos` only, tests, and reports; Grove releases; this session vendors the release
before merging into `development` (the rendered `release.sh` refuses an `-rc` dependency, and
so does `vendor-acorn-pos.sh` on `development`).

Never copy Mallool's Supabase project refs or connection strings into anything under Grove.

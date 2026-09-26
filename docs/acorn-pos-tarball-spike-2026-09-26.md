# Tarball spike — result (2026-09-26)

Stage 3 step S of `acorn-pos-stage3-plan-2026-09-15.md` §7.1. Question: does `@acorn/pos`
work for a host in another repository when installed from an `npm pack` tarball under
`node_modules`, with no workspace, and does Mallool's `schema.sql` load from empty on the
proofs' Postgres image so the replay harness can be built on it? **Answer: yes to both,
with three findings that change G1–G3.** Everything ran in a disposable `git clone` of
Mallool at `02f8a6d` in the session scratchpad; Mallool's repository and databases were
not touched. The clone and the container were deleted afterwards.

## What was built

`npm pack -w @acorn/pos` of `development` at `f69019d` (`acorn-pos-0.1.0-dev.tgz`, 266 KB,
197 files) installed into the clone with `npm install ./vendor/acorn-pos-0.1.0-dev.tgz`
(`package.json` spec `file:vendor/…`, lockfile `resolved` + `integrity`, `node_modules/.bin/
acorn-pos` present). Host wiring as the plan's §5.3–5.4: `lib/acorn-pos.ts` (brand
`mallool` / `mallool-pos`, `Asia/Beirut`, both currencies, home `/overview`, calendar mode,
`zeroCostPort`), `middleware.ts` from `createAuthMiddleware` with `legacyRedirects`
`/today → /overview`, `<AcornPosProviders>` in the root layout, `transpilePackages`,
`@import "@acorn/pos/styles.css"` + `@source "../node_modules/@acorn/pos/src"`, the
`server-only` vitest stub, `tests/acorn-pos.contract.test.ts`. Mallool's copies of the
mounted surface deleted; all 29 manifest entries mounted (the exclusion file does not exist
yet). Public values of DoubleJ's local Supabase stack baked in for the Worker run; the
`global_fetch_strictly_public` flag dropped in the scratch copy so workerd could reach
`127.0.0.1`.

## Pass criteria, observed

| Criterion | Result |
|---|---|
| CLI from `node_modules` | **Fails** as predicted: `npx acorn-pos mount --check` → `ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING` (Node 22.18 refuses to strip types under `node_modules`; `bin/ts-resolve-hooks.mjs` only resolves). G1 |
| CLI from the Grove checkout with the clone as cwd | `mount`: 29 files; `mount --check`: nothing unknown; `sync`: migrations copied, `public/sw.js` rendered |
| `tsc --noEmit` | clean |
| vitest loading `@acorn/pos/testing` from `node_modules` | loads with no configuration (vite-node inlines `.ts`); `assertHostMounts`, `assertMiddlewareMatcher`, `assertWorkerName` pass |
| `assertMigrationsSynced` | **Fails**: all 68 Mallool migrations sort before the baseline and are reported as `order`. A host with a pre-module history needs the ordering rule switched off. G2 |
| `assertServiceWorkerSynced` | Fails only because the shell differs (below) |
| Rendered `public/sw.js` vs Mallool's | Byte-identical outside comments **when rendered with `--shell /pos`**; the textual default takes `paths.home` (`/overview`), which would change the offline fallback shell. Mallool's offline shell is `/pos`, its home is `/overview`; the two must be separate settings. G2. Consequence for D15: no cache bump |
| `next build` | exit 0; 84 lines of routes incl. `/pos`, `/pos/history`, `/pos/tables/[id]`, `/day-close`, `/overview`, `/api/tabs`, `/api/day-closes`, middleware; no "inferred your workspace root" warning; no `outputFileTracingRoot` needed |
| `opennextjs-cloudflare build` | exit 0; no monorepo shim (`handler.mjs` is the handler, 14 `acorn` references inside) |
| `wrangler dev` + curl | `/login` 200; `/pos` 307 → `/login`; `/today` 307 → `/overview`; `GET /api/tabs` and `POST /api/sales` → `{"error":"Unauthorized"}` 401; `/sw.js` serves `mallool-v4`; `/manifest.json` keeps `"id": "/pos/tables"`; no errors in the dev log |
| Mallool `schema.sql` at `02f8a6d` from empty on `public.ecr.aws/supabase/postgres:17.6.1.121` | exit 0: 27 tables, 38 public functions, 2 public triggers, no duplicate overloads, no `\restrict` markers |
| The four module migrations over that schema | all four exit 0: 28 tables, 44 functions (the 6 `acorn_pos_*` helpers added, 16 bodies replaced), one overload per name, the four triggers (`acorn_pos_stamp_sales`, `acorn_pos_stamp_tabs`, `ledger_marks_close_stale`, `tab_items_clamp_delivered` — the last two reuse Mallool's names), `sales.channel` NOT NULL default `'quick'`, `sales.business_date` NOT NULL, `order_id`/`tab_id` kept, settings row `Asia/Beirut` / `calendar` |

## Findings that change the plan

1. **G1 as planned**: the loader hook must strip types itself (`stripTypeScriptTypes` in a
   `load` hook) — confirmed necessary, not just suspected.
2. **`acorn-pos.json` gains two keys besides `exclude`**: `"swShell"` (the offline shell
   path when it differs from `paths.home`; read by `sync`, `sync --check` and passed by the
   contract test) and `"preBaselineMigrations": "allow"` (switches the ordering rule off for
   a host whose history predates the baseline; the byte-for-byte check stays). Both land in
   G2 with the exclusions; DoubleJ has no file and keeps today's behaviour.
3. **The harness can be built on `schema.sql`**: it loads from empty on the proofs' image
   and the baseline applies over it. The plan's §8.2 side (a) is real.

## Not exercised

The deployed Worker (only `wrangler dev`); a real sign-in (DoubleJ's local stack held no
Mallool user); the products pages under exclusion (they do not exist yet); the adoption
migration and `record_handover` (M7); anything on an installed till.

# The Acorn POS host contract

What `@acorn/pos` exports, what a host must provide, and the rules that keep the two in
step. The extraction plan (`Grove/docs/acorn-pos-extraction-plan-2026-09-08.md` §3.4) is
where this contract was designed; this file is what landed.

## Layers and subpath exports

| Subpath | Layer | May import | Runs |
|---|---|---|---|
| `@acorn/pos/core/*` | **core** — domain, offline engine, flows, the client API facade | nothing from `react`, `next`, `server-only`, or the other layers | browser and server |
| `@acorn/pos/server` | **server** — config singleton, Supabase clients, session, `authedRoute`, guards | core | server only (`import 'server-only'`) |
| `@acorn/pos/api/*` | **api** — the route handlers, one module per route | core, server | server only |
| `@acorn/pos/react` | **react** — `'use client'` components, hooks, providers | core (never server/api/pages, `next/headers`, `next/server`) | browser |
| `@acorn/pos/pages/*` | **pages** — server components for the screens | anything | server |
| `@acorn/pos/middleware` | `createAuthMiddleware`, `MIDDLEWARE_MATCHER` | core | edge |
| `@acorn/pos/manifest` | `ROUTE_MANIFEST`, `mountFileSource` | — | tooling |
| `@acorn/pos/testing` | the five `assert*` host checks | manifest, middleware | vitest |
| `@acorn/pos/styles.css` | the one utility class the components need | — | — |

ESLint pins the layer rules (`eslint.config.mjs`, verified by `src/boundaries.test.ts`).

## Integration levels

- **L1 — the app**: mount every page and route from the manifest (`npx acorn-pos mount`),
  wrap the root layout in `<AcornPosProviders>`, add the middleware. DoubleJ.
- **L2 — the screens, own navigation**: the same, with the host's own layout, nav and
  extra pages beside the module's — and, where the host keeps its own page at one of the
  module's URLs (Mallool's overview, stats and catalog), that entry listed in
  `acorn-pos.json` `exclude` so `mount` leaves it alone (`docs/mount-manifest.md`).
- **L3 — the logic, own UI**: `core/*` and `server`/`api/*` only. The components in
  `react` are optional; the offline engine, the payment flow, the attempt gate and the
  client API facade are all in `core`, so a custom UI keeps every invariant by calling
  them. `docs/core-api.md` is that surface.
- **L4 — the database and the SQL functions**: the baseline migrations and
  `record_sale` / `checkout_tab` / `pay_tab_items` / `close_day` … as the contract, with
  the host's own server.

## What the host provides

1. **A Supabase project per environment** with the three baseline migrations applied
   (`npx acorn-pos sync` copies them into `supabase/migrations/`; `supabase db push`
   applies them) and the host bootstrap migration after them (`npx acorn-pos render`
   writes it once, stamped after the baseline: the `profiles` table, the new-user
   trigger, the settings row). Every host migration sorts after the baseline files.
2. **`lib/acorn-pos.ts`** — `configureAcornPos({...})`, imported for its side effect by
   every mounted route file. Fields:

   | Field | Meaning |
   |---|---|
   | `brand.name` | shown in copy (the window-lock sentence, the overview) |
   | `brand.swCacheName` | the service worker's cache name; `brand.idbName` (default `<swCacheName>-pos`) the IndexedDB database |
   | `timeZone` | the business's local zone, for every date on the server and the client; must equal `acorn_pos_settings.time_zone` |
   | `currencies` | `{ primary: 'usd', secondary?: { code: 'lbp', label, cashStep? } }` — without `secondary` the LBP fields disappear from payment and day-close. `cashStep` (absent = 1) is the LBP multiple every payment and tip is taken to; it must equal `acorn_pos_settings.lbp_cash_step`, set in a host migration after `20261227000001` |
   | `paths.home`, `paths.login` | where the guard sends a signed-in and a signed-out user |
   | `auth.rolesSource` | the table/columns the role lookup reads (default `profiles.id → role`) |
   | `businessDay.mode` | `'calendar'` or `'explicit'`; must equal `acorn_pos_settings.business_day_mode` (the SQL row is what the functions read; the TS field drives copy) |
   | `ports.cost` | `CostPort` — unit cost per product for the COGS snapshot; `columnCostPort('unit_cost_usd')` or `zeroCostPort`, or the host's own model |
   | `ports.stock` | optional `StockPort` — on-hand and reserved per product, for the oversell warning; absent = no warning |

3. **Auth**: the login, password-reset and `/auth/confirm` pages (host-owned; the module
   exports the server client factory), accounts invited from the Supabase dashboard,
   roles in the `rolesSource` table. Public signup disabled.
4. **The root layout** with `<AcornPosProviders config={acornPos.clientConfig}>` around
   the app; `app/globals.css` importing `@acorn/pos/styles.css` and declaring
   `@source "../../Acorn/packages/pos/src"` so Tailwind sees the module's classes.
5. **`middleware.ts`** from `createAuthMiddleware({ loginPath, homePath, publicPaths?,
   legacyRedirects? })`, with `MIDDLEWARE_MATCHER` pasted as a literal (Next reads it
   statically; the contract test checks they agree).
6. **The mounted files** — generated, never edited: the pages under `app/(pos)/…` and the
   routes under `app/api/…` from the manifest, `public/sw.js` rendered from the template.
7. **Environment**: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`,
   `SUPABASE_SECRET_KEY` (server only). Deployment, branding, icons, `manifest.json`.
8. **`tests/acorn-pos.contract.test.ts`** calling the five assertions from
   `@acorn/pos/testing` — the CI guard that the host is still in step (mounts,
   migrations and their order, the service worker, the middleware matcher, the Worker name).

## What the module owns

- The nine tables and 22 functions of the baseline (`docs/migrations.md`); a host adds
  its own tables and migrations *after* them and never edits the baseline files.
- The API paths `api/tabs/**`, `api/sales/**`, `api/day-closes/**`, `api/menu-sections/**`,
  `api/products/**` — a host route under one of these fails `mount --check`.
- The URL surface of its pages (`/pos`, `/pos/history`, `/pos/tables/[id]`, `/day-close`,
  `/stats`, `/overview`, `/products`, `/settings/menu-sections`): the components link to
  these paths.
- The role names `owner` and `cashier`, and which routes each may call
  (`src/routeGates.test.ts`).

## Rules

- **A host writing `ledger_entries` or `sales` directly must stamp `business_date`**
  (or leave it null on `sales` and let the trigger derive it — then the explicit day
  opens as for any sale). A host's own sale path sets `channel = 'external'`.
- **A host table the server must read needs its own grants**: `grant select, insert,
  update, delete on table … to service_role` (and the revoke from `anon`,
  `authenticated`), as the bootstrap does for `profiles`. Default privileges differ
  between Supabase images; the module never relies on them.
- **The settings row is load-bearing**: every function raises
  `ACORN_POS_SETTINGS_MISSING` without it. The bootstrap migration writes it; keep
  `time_zone`, `business_day_mode` and `lbp_cash_step` equal to `lib/acorn-pos.ts`.
- **Shipped migrations are immutable** (CHECKSUMS). A change is a new file — from the first
  database that applies them. Until DoubleJ's first `supabase db push` no database has, so
  a defect in the baseline is corrected in place and CHECKSUMS re-pinned (round 2 did this)
  rather than carried into every future host's history as a fourth file.
- **Every server-side tab mutation goes through `api.tabs.*`** in `core/client`, which
  runs the attempt gate; a custom UI must not call the routes directly.
- **The service worker and the mount files are generated**; `npx acorn-pos sync --check`
  and `mount --check` (and the contract test) fail on a hand edit.

## A host outside the workspace

DoubleJ consumes the package through the npm workspace (`"@acorn/pos": "*"`, a symlink).
A host in its own repository (Mallool) vendors a tarball instead; everything above holds,
plus:

- **The dependency**: `npm pack -w @acorn/pos` in Grove (the release script does it) →
  `vendor/acorn-pos-<version>.tgz` in the host → `"@acorn/pos": "file:vendor/acorn-pos-<version>.tgz"`.
  npm copies the package under `node_modules` and records `resolved` + `integrity` in the
  lockfile; the transitive dependencies install from the registry. A release candidate
  (`<next>-rc.<sha>`, from `Acorn/scripts/pack-candidate.sh`) is for a host feature branch
  only: the rendered `release.sh` refuses to release one.
- **`next.config.ts`**: `transpilePackages: ['@acorn/pos']`; no `outputFileTracingRoot`
  (the package lives inside the app; there is no monorepo shim).
- **`app/globals.css`**: `@import "@acorn/pos/styles.css"; @source "../node_modules/@acorn/pos/src";`
  — Tailwind's automatic detection skips `node_modules`.
- **vitest**: alias `server-only` to a stub (`tests/stubs/server-only.ts`, as DoubleJ) so
  `lib/acorn-pos.ts` imports in the contract test; `@acorn/pos/testing` loads from
  `node_modules` with no other setting (vite inlines `.ts`).
- **Node ≥ 22.13** (`.nvmrc`; `engines` in the package): the CLI strips its own types (`bin/ts-resolve-hooks.mjs`).
- **`acorn-pos.json`** when the host keeps its own pages at module URLs, caches a shell other
  than `paths.home`, or has migrations that predate the baseline (`docs/mount-manifest.md`).
- **`render`** with `--no-bootstrap` when `profiles` already exists, `--dev-ref 127.0.0.1`
  for a local dev stack, and the host's own tag prefix.

`docs/releasing.md` says how a version reaches such a host.

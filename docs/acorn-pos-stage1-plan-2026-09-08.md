Approved 2026-09-08 by Marwan. Refines §5.1 of `acorn-pos-extraction-plan-2026-09-08.md`.

# Stage 1 — Acorn POS extraction, detailed plan (2026-09-08)

Refines §5.1 of the approved master plan (`docs/acorn-pos-extraction-plan-2026-09-08.md`). On approval this file is saved as `docs/acorn-pos-stage1-plan-2026-09-08.md`. Stage 1 runs on a feature branch off `development`; nothing touches Mallool.

## 1. Context

Stage 0 built the workspace. Stage 1 produces `@acorn/pos` as a real package and the stripped Mallool snapshot as the DoubleJ host, with every route mounted and building, but no DoubleJ database yet (Stage 2). Two decisions taken after the master plan shape this stage: the four-layer UI/logic split with every gate in `core`, and the explicit open-until-closed business day. Both are designed here at file and SQL level. Sources: a complete import inventory of the 130-odd files that move or stay, and a line-level register of the 16 Postgres functions.

## 2. Scope and deliverables

**Delivers**
- `Acorn/packages/pos`: the package with layers `core / server / api / react / pages`, subpath exports, ESLint layer rules, its own vitest suite (the ≈30 moved test files plus new ones), the three baseline migrations, the `acorn-pos` CLI (`mount`, `sync`, `--check`), the service-worker template, host templates, `docs/{contract,invariants,mount-manifest,migrations,core-api}.md`.
- `DoubleJ/`: the whitelisted remainder of the Mallool snapshot, rebranded only where the code forces it, with the generated mount files, `lib/acorn-pos.ts`, `middleware.ts` from the helper, `<AcornPosProviders>` in the root layout, and a passing `next build` + `opennextjs-cloudflare build`.
- `scripts/db-proofs.sh` + `supabase/proofs/*.sql` in the package: the executable pin for the SQL, run against a local Supabase stack (Docker).
- The business-day model, channel column, cost/stock ports, `record_sale` decomposition, config seam.
- `Acorn/DEBT.md` seeded with inherited debt; `Acorn/REVIEW-LOG.md` ready for review rounds.

**Does not deliver** (Stage 2): a DoubleJ Supabase project, env files with values, brand assets, menu data, deploy, the owner's smoke test. DoubleJ's dev server runs against no database at the end of Stage 1; `next build` proves the wiring, the proofs prove the SQL, vitest proves the TypeScript.

**Done criterion for the stage:** at the Grove root `npm test`, `npm run typecheck`, `npm run lint` green; in `DoubleJ/` `npx next build` and `npx opennextjs-cloudflare build` succeed with all 28 manifest routes mounted; `npx acorn-pos mount --check && npx acorn-pos sync --check` pass; `scripts/db-proofs.sh` green; the feature branch merged `--no-ff` into `development` after a review round (or more, Marwan's call).

## 3. Challenge points — judgment calls in this stage

| Call | Alternative | Recommendation | Cost |
|---|---|---|---|
| Business-day **mode switch** (`calendar` / `explicit`) in settings, Mallool on `calendar` | Explicit mode for everyone | Switch | One branch in one SQL function; in exchange Mallool's Stage 3 identity holds even when a close is forgotten |
| Business date **stamped as a column** on `sales`, `ledger_entries`, `tabs` | Derive at read time from `occurred_at` and the close history | Column | Three columns and three backfills; in exchange the day a sale belongs to never changes retroactively when a close is added, which is the same attestation principle `day_closes.expected_*` follows |
| The open day is **state** (`acorn_pos_settings.open_business_date`), not inferred from sales | Infer "most recent unclosed date with activity" | State | One nullable column and one clear on close; the inference is hijacked by any backdated sale into a date that never gets a close, and it scans every earlier sale (design review, defect A1) |
| Stamping and day-opening in **one `before insert` trigger** on `sales` and `tabs` | Explicit stamps inside `record_sale`, `sync_tab` and the `openTab` service | Trigger | One function instead of three writers; a host's own insert path (Mallool's handover) is stamped too |
| A **settings-row lock** in `record_sale` and `close_day` | No lock (accept the sale-versus-close race) | Lock | Every sale serialises on one row — free on a one-till POS; without it a sale can commit after `close_day` read its expected total and never stale-flag it (defect A4) |
| `amend_day_close` stamps `amended_at`, never `closed_at` | Keep bumping `closed_at` | `amended_at` | One column; `closed_at` must stay the first-close instant because the late-drain rule keys on it (defect A3) |
| Cashier re-count allowed for **12 hours** after the close or last amendment | Same calendar date (today's rule) | 12 hours | Under explicit days the calendar rule refuses a cashier their own count at 00:40; a Mallool-visible delta, recorded for Stage 3 |
| `close_day` refuses a **future** business date in both modes | Explicit mode only | Both | Mallool accepts a future date today; harmless, recorded as a delta |
| Offline tab checkouts carry their **tap instant** (`occurredAt = closedAt`) | Server stamps drain time (today) | Tap instant | A drain crossing midnight is misfiled today; with the change it lands on the tap day — an improvement, and a Mallool-visible delta |
| Baseline in **three files** (tables / functions / grants) | One file | Three | Ordering rules between them (helpers used by defaults must precede the tables file's default expressions — resolved by putting the pure helpers at the top of the tables file) |
| **Spike on a throwaway branch**, keep only its write-up | Spike inside the feature branch | Throwaway | Nothing from the spike survives except a doc; the real files come from the snapshot |
| Snapshot via **`git archive` at `02f8a6d`** | `rsync` of the working tree | `git archive` | Exactly the committed state, no ignored or untracked files, provenance in the commit message |
| `lib/api/client.ts` split: module keeps POS endpoints, host composes | Keep one fat facade in the module | Split | Mallool composes `{ ...acornApi, receipts, … }` at Stage 3 |
| `routeGates` becomes two tests (module scans `src/api`, host scans its `app/api`) with the `> 30` guard replaced by an explicit expected list | One test in the host | Two | The module's gates are locked where the code lives; a host cannot un-gate a module route silently |
| `attemptGate` inside `api.tabs.*` mutators | Leave the gate in the components (today's eight call sites) | Inside | A custom UI cannot bypass it; the components lose one call each (shape in §9) |
| Proofs via `supabase start` locally | Run proofs only against DoubleJ dev in Stage 2 | Local | Docker stack per run (~1 min); in exchange the SQL has an executable pin inside Stage 1 |
| Feature branch merged at Stage 1 done, before Stage 2 | One branch across both stages | Merge at Stage 1 | A review round on the extraction itself before infrastructure work starts |

## 4. Package layout and layer rules

```
Acorn/packages/pos/
├── package.json  tsconfig.json  vitest.config.ts  eslint.config.mjs  README.md
├── bin/acorn-pos.mjs                 # mount | sync  [--check] [--force]
├── assets/sw.js                      # template: __ACORN_SW_CACHE__, __ACORN_SW_SHELL__
├── supabase/config.toml              # from `supabase init`, for the local proofs stack only
├── supabase/migrations/*.sql + CHECKSUMS
├── supabase/proofs/*.sql             # SQL assertions (see §13)
├── scripts/db-proofs.sh
├── templates/                        # host-bootstrap.sql, reset-pos-data.sql, scripts/*, manifest.json, _headers, acorn-pos.config.example.ts
├── docs/                             # contract.md, invariants.md, mount-manifest.md, migrations.md, core-api.md
└── src/
    ├── core/                         # NO react, NO next/*, NO server-only
    │   ├── config/                   # AcornPosConfig types, ClientConfig, get/setClientConfig
    │   ├── types.ts                  # Database types for module tables (+ Tables<'tabs'> etc.)
    │   ├── money/  calendar/  tabs/  ledger/  products/  menu/
    │   ├── offline/                  # db, outbox, sync, tabSync, tabsStore, drainEngine, lock, net, conflicts, translate*
    │   ├── flows/                    # payment, dbError, oversell, menuGroups, writeBatch
    │   └── client/                   # api.ts (POS endpoints; tab mutators run attemptGate), attemptGate.ts, isTransientAuthError re-export
    ├── server/                       # `import 'server-only'` at every entry
    │   ├── index.ts  config.ts  supabase.ts  authedRoute.ts  session.ts (requireSession)
    │   └── auth/  roles.ts  guard.ts  transientAuth.ts
    ├── api/                          # route-handler modules, bracket-free names (tabs/by-id.ts …)
    ├── react/                        # 'use client' components + hooks + providers (+ cn.ts, menuPalette.ts)
    ├── pages/                        # server components: pos, pos-history, tab-detail, day-close, stats, overview, settings-menu-sections, products, products-new, products-edit
    ├── middleware.ts  manifest.ts  styles.css
    └── testing/                      # assertHostMounts, assertMigrationsSynced, assertServiceWorkerSynced, assertMiddlewareMatcher
```

ESLint zones (both `no-restricted-imports` on specifiers and `import/no-restricted-paths` on resolved paths, pinned by `src/boundaries.test.ts` that reads the computed config):
- `src/core/**` may not import `react`, `react-dom`, `next`, `next/*`, `server-only`, `src/server/**`, `src/api/**`, `src/react/**`, `src/pages/**`.
- `src/server/**` and `src/api/**` may not import `src/react/**`, `src/pages/**`.
- `src/react/**` may not import `src/server/**`, `src/api/**`, `src/pages/**`, `next/headers`, `next/server`, `server-only`.
- `src/pages/**` may import anything.
- No `@/` alias anywhere in the package; relative imports only.

`package.json` per master plan §4.2 (`exports`: `./core/*`, `./server`, `./api/*`, `./react`, `./pages/*`, `./middleware`, `./manifest`, `./testing`, `./styles.css`; peers `next >=16.2.11 <17`, `react ^19.2`, `react-dom ^19.2`, `@supabase/ssr ^0.6.1`, `@supabase/supabase-js ^2.49.8`, `zod ^4.4`; deps `idb`, `clsx`, `tailwind-merge`, `lucide-react`, `server-only`). Root `tsconfig.base.json` shared by both workspaces.

## 5. Disposition — every file (source under `MalloolApp/`, destination under `Acorn/packages/pos/src/` unless noted)

Legend: **core / server / api / react / pages** = layer; **host** = stays in `DoubleJ/`; **drop** = deleted from the snapshot; **Mallool** = not copied (stays in Mallool only). "Change" lists what edits beyond the import codemod.

**Offline engine and pure flows → core**

| Source | Destination | Change |
|---|---|---|
| `lib/features/pos/offline/{db,types,outbox,sync,tabSync,tabsStore,conflicts,drainEngine,lock,net,translateMoneyIssue,translateSaleIssue}.ts` | `core/offline/*` | `db.ts`: `DB_NAME` → `getClientConfig().idbName` read inside `getDB()` (default `acorn-pos`); `types.ts` imports `../ledger/schema`; `tabSync.ts` `buildPayload` sends `occurredAt: checkout.occurredAt ?? closedAt`; `tabsStore.ts` exports `UNSYNCED_LOCAL_MSG` beside `ATTEMPT_EDIT_MSG` |
| `lib/features/pos/offline/*.test.ts` (10 files), `lib/features/pos/ui/writeBatch.test.ts` | beside their sources | `sync.lockorder.test.ts`, `tabSync.drain.test.ts`: mock value `'pos-tab-sync'` (cosmetic fix) |
| `lib/features/pos/ui/writeBatch.ts` | `core/flows/writeBatch.ts` | none |
| `app/(pos)/pos/tables/payment.ts` + test | `core/flows/payment.ts` | none (uses `crypto.randomUUID`, fine in Node 22) |
| `app/(pos)/pos/tables/dbError.ts` + test | `core/flows/dbError.ts` | the window-lock sentence becomes `windowLockMessage(brandName)`; test passes a fixture brand |
| `app/(pos)/pos/oversell.ts` + test | `core/flows/oversell.ts` | `OversellProduct` drops `cost_class`; a product is checked only if the stock map contains it |
| `app/(pos)/pos/menuGroups.ts` + test | `core/flows/menuGroups.ts` | none |
| `app/(pos)/pos/tables/attemptGate.ts` + 2 tests | `core/client/attemptGate.ts` | wrapped by the client API (§9) |
| `lib/api/client.ts` | `core/client/api.ts` | keep `tabs`, `sales`, `dayCloses`, `menuSections`, `products`; drop 12 bakery groups; tab mutators call `attemptGate` |
| `lib/api/client.test.ts` | `core/client/api.test.ts` | none |
| `lib/auth/transientAuth.ts` | `core/client/transientAuth.ts` (re-exported from `server` and `middleware`) | none |

**Domain → core**

| Source | Destination | Change |
|---|---|---|
| `lib/domain/tabs/{delivery,totals,schema,serverTab,service}.ts` + 4 tests | `core/tabs/*` | `service.ts`: `checkoutTab`/`payTabItems` take `ports: { cost: CostPort }`; send `channel: 'tab'`; no `products/cost` import |
| `lib/domain/ledger/{dayClose,schema,service,types}.ts` + 2 tests | `core/ledger/*` | `recordSaleSchema` drops `orderId`, gains `businessDate?`; `recordSale(sb, input, ports)`; `channel: 'quick'`; new `currentBusinessDate(sb)`; `listPosSales` gains `businessDate` filter and returns `businessDate` |
| `lib/domain/money/index.ts` | `core/money/index.ts` | `ReceiptCurrency` → local `Currency` type |
| new `core/money/format.ts` | — | `formatUSD`, `formatUSDFine` (from `lib/utils.ts`), `formatLbp` (the three inline `fmtLbp`) |
| `lib/utils.ts` (calendar half, lines 34–151) + `lib/utils.test.ts` | `core/calendar/index.ts` + test | `createBusinessCalendar(timeZone)` returning `{ today, dayOf, dayStartIso, weekStartDay, weekStartIso, middayUtcIso, formatDate, formatLongDate, formatSaleDate, formatSaleTime, formatWeekRange }`; the test builds a Beirut calendar and keeps every assertion; `tomorrowInBeirut` dropped (dead) |
| `lib/utils.ts` `cn` | `react/cn.ts` | none |
| `lib/utils.ts` `formatGrams` | Mallool | bakery |
| `lib/domain/products/{schema,service,types}.ts` | `core/products/*` | core fields only: `name`, `sectionId`, `retailPrice`, `menuVisible`, `unitCostUsd?`; direct inserts (no `create_product` RPC); `bom.ts`, `cost.ts`, `lib/pricing.ts` + their tests → Mallool |
| `lib/queries/reference.ts` (`listMenuSections`), `lib/validators/menuSections.ts` | `core/menu/{queries,schema}.ts` | rest of `reference.ts` → Mallool |
| `lib/types.ts` | `core/types.ts` | only module tables, with `tabs`, `tab_items`, `acorn_pos_settings` added and the new columns (`channel`, `business_date`, `unit_cost_usd`, `amended_at`, `open_business_date`); `ProductCostClass`, `CustomerKind`, bakery tables → Mallool |
| new `core/config/` | — | `AcornPosConfig`, `ClientConfig`, `getClientConfig`/`setClientConfig`, `CostPort`, `StockPort`, `zeroCostPort`, `columnCostPort` |

**Server layer**

| Source | Destination | Change |
|---|---|---|
| `lib/api/handlers.ts` | `server/authedRoute.ts` | factories and `fetchUserRole` from `getAcornPos()`; passes `ports` into the handler context |
| `lib/supabase-server.ts`, `lib/supabase-admin.ts` | `server/supabase.ts` | none (env names unchanged) |
| `lib/auth/roles.ts` + test | `server/auth/roles.ts` | `fetchUserRole` reads `config.auth.rolesSource` |
| `lib/auth/guard.ts` | `server/auth/guard.ts` | `redirect(config.paths.home)`; new `requireSession()` (the guard half of `AppShell`) |
| new `server/config.ts` | — | `configureAcornPos`, `getAcornPos` (`globalThis` symbol so HMR does not duplicate), `clientConfig` |
| `lib/auth/routeGates.test.ts` | `src/routeGates.test.ts` | scans `src/api`; explicit expected file list instead of `> 30`; owner-only `menu-sections`, `products`, `sales/date`; must-stay-open `sales`, `sales/tip`, `tabs/**`, `day-closes/index`; in-handler markers `actor !== 'owner'` and `canCashierRecount(` |
| `lib/boundaries.test.ts` | `src/boundaries.test.ts` | representative files per layer; asserts the four layer rules |

**API layer** (19 files, bracket-free names)

| Source | Destination |
|---|---|
| `app/api/tabs/route.ts` → `api/tabs/index.ts`; `tabs/sync` → `api/tabs/sync.ts`; `tabs/[id]` → `api/tabs/by-id.ts`; `tabs/[id]/checkout` → `api/tabs/checkout.ts`; `tabs/[id]/pay` → `api/tabs/pay.ts`; `tabs/[id]/reopen` → `api/tabs/reopen.ts`; `tabs/[id]/items` → `api/tabs/items.ts`; `tabs/[id]/items/[itemId]` → `api/tabs/item-by-id.ts`; `tabs/[id]/payments/[saleId]` → `api/tabs/payment-probe.ts` | body unchanged except imports |
| `app/api/sales/route.ts` → `api/sales/index.ts`; `sales/[id]/tip` → `api/sales/tip.ts`; `sales/[id]/date` → `api/sales/date.ts` | `sales/index` loses `orderId` handling with the schema |
| `app/api/day-closes/route.ts` → `api/day-closes/index.ts`; `day-closes/[id]` → `api/day-closes/by-id.ts` | `by-id`: the same-calendar-date rule → `canCashierRecount(existing, new Date())` |
| `app/api/menu-sections/**` → `api/menu-sections/{index,by-id}.ts`; `app/api/products/**` → `api/products/{index,by-id}.ts` | none |
| `app/api/sign-out/route.ts` → `api/sign-out.ts` | redirect target `config.paths.login` |
| `app/(auth)/auth/confirm/route.ts` | **host** (uses the cookie client; module exports nothing for it) | imports `@acorn/pos/server` for the client factory |

**React layer**

| Source | Destination | Change |
|---|---|---|
| `components/{OutboxProvider,TabSyncProvider,SyncBanners,useEngineState,RegisterSW}.tsx` | `react/providers/*` + `react/providers.tsx` (`AcornPosProviders`) | the provider sets the client config synchronously during render |
| `app/(pos)/pos/{PosHome,PosClient,MenuPicker,SyncPill,SaleDateEditor,usePosBack}.*` | `react/pos/*` | `usePosBack` gains `'use client'`; calendar via `useAcornPos().calendar`; `PosClient`'s "untouched date" compares to a `businessDate` prop |
| `app/(pos)/pos/menuPalette.ts` | `react/pos/menuPalette.ts` | none (Tailwind literals stay literal) |
| `app/(pos)/pos/tables/{TablesBoard,PaymentFields,usePayment}.*` | `react/tables/*` | brand sentence; `businessDate` prop; `usePayment` unchanged (`payItems` stays ungated) |
| `app/(pos)/pos/tables/[id]/TabDetailClient.tsx` | `react/tables/TabDetailClient.tsx` | the eight `attemptGate` sites collapse into plain `api.tabs.*` calls (§9); `ReopenButton` and `TabNameEditor` drop their explicit gate calls |
| `app/(finance)/day-close/{DayCloseForm,RecountForm}.tsx` | `react/day-close/*` | `formatLbp` from core; LBP fields gated on `currencies.secondary`; "day still open" notice; refuses to submit while sync queues are non-empty |
| `app/(protected)/settings/menu-sections/MenuSectionList.tsx` | `react/settings/MenuSectionList.tsx` | none |
| `app/(catalog)/products/ProductForm.tsx` | `react/settings/ProductForm.tsx` | rewritten to core fields (name, section, price, visible, unit cost); `refData.ts` → `pages/products` reads sections only |
| `components/SignOutBar.tsx` | `react/SignOutBar.tsx` (server component, no hooks) | `action` stays `/api/sign-out` |

**Pages layer** (server components)

| Source | Destination | Change |
|---|---|---|
| `app/(pos)/pos/page.tsx` | `pages/pos.tsx` | `StockPort` optional; `currentBusinessDate`; today's total = `listPosSales({ businessDate })` |
| `app/(pos)/pos/history/page.tsx` | `pages/pos-history.tsx` | group by `businessDate`; week via calendar; the local `TZ` literal goes |
| `app/(pos)/pos/tables/[id]/page.tsx` | `pages/tab-detail.tsx` | none |
| `app/(finance)/day-close/page.tsx` | `pages/day-close.tsx` | `currentBusinessDate`; notice when it differs from the calendar date |
| `app/(protected)/stats/page.tsx` | `pages/stats.tsx` | calendar via config |
| `app/(protected)/settings/menu-sections/page.tsx` | `pages/settings-menu-sections.tsx` | none |
| `app/(catalog)/products/{page,new/page,[id]/page}.tsx` | `pages/products{,-new,-edit}.tsx` | core fields; no cost card |
| new `pages/overview.tsx` | — | today's revenue (open business day), open-tab count, close status, `SignOutBar` |
| `app/(pos)/pos/{sale,sale/history,tables,tables/history}/page.tsx` (redirects) | drop | Mallool-only legacy URLs (Mallool keeps them via `legacyRedirects`) |

**Cross-cutting**

| Source | Destination | Change |
|---|---|---|
| `middleware.ts` | `src/middleware.ts` | `createAuthMiddleware({ loginPath, homePath, publicPaths, legacyRedirects })`, `MIDDLEWARE_MATCHER` |
| `public/sw.js` | `assets/sw.js` | cache name and shell placeholders; comments de-branded |
| `app/globals.css` `.no-scrollbar` | `src/styles.css` | |
| `scripts/reset_pos_data.sql` | `templates/reset-pos-data.sql` | POS tables only |
| `supabase/migrations/*` (68), `schema.sql`, `seed.sql` | drop | baseline replaces them |

**Host (`DoubleJ/`) — kept from the snapshot**

`app/(auth)/{AuthShell.tsx, login/page.tsx, login/LoginForm.tsx, forgot-password/page.tsx, reset-password/page.tsx, auth/confirm/route.ts}` (brand text → DoubleJ; imports `@acorn/pos/server` for the server client), `app/layout.tsx` (brand metadata; `<AcornPosProviders>`), `app/page.tsx` (redirect `/pos`), `app/globals.css` (+ `@import "@acorn/pos/styles.css"; @source "../../Acorn/packages/pos/src";`), `components/AppShell.tsx` (three lines over `requireSession()` + `BottomNav`), `components/BottomNav.tsx` (entries `/pos`, `/pos/history`, `/day-close`, `/stats` owner, `/settings` owner; imports `cn` and `AppRole` from the package), `lib/supabase.ts` (browser client; types from `@acorn/pos/core/types`), `middleware.ts` (from the helper + pasted matcher literal), `next.config.ts` (DoubleJ refs placeholder guard, `transpilePackages`, `outputFileTracingRoot`), `open-next.config.ts`, `wrangler.jsonc` (`doublej`), `postcss.config.mjs`, `tsconfig.json`, `vitest.config.ts` (host tests), `eslint.config.mjs` (trimmed to host rules), `public/{manifest.json (DoubleJ, id '/pos'), _headers, icons/}` (placeholder icons), `scripts/{backup_prod_db.sh, pgurl.sh, backup.env.example, release.sh, refresh-dev.sh, com.doublej.dbbackup.plist}` (rendered from the package templates, not the Mallool copies), `README.md` (already written in Stage 0), `.env.example`, `.dev.vars.example`. New: `lib/acorn-pos.ts`, `app/(pos)/layout.tsx`, `app/(pos)/settings/page.tsx` (card index: menu sections, products, stats), `tests/acorn-pos.contract.test.ts`, the 28 generated mount files.

**Dropped from the snapshot** (everything else): `app/(pos)/demand/**`, `app/(production)/**`, `app/(protected)/{overview,receipts,settings/*}` except the menu-sections page that moved, `app/(catalog)/products/refData.ts`, `app/api/{demand,production,inventory,recipes,flour-compositions,ingredients,additional-costs,receipts,customers,customer-subscriptions,stores}/**`, `lib/domain/{orders,production,inventory}/**`, `lib/domain/products/{bom,cost}.ts` + tests, `lib/pricing.ts` + test, `lib/queries/{customers,overview,receipts}.ts`, `lib/services/**`, `lib/validators/*` except `menuSections`, `lib/hooks/**`, `components/{EntityPicker,CustomerPicker,IngredientPicker,StorePicker,ProductPicker,KindChip,ProductCostCard}.tsx`, `scripts/{migrate_sheet.py,reset_live_data.py,requirements.txt,README.md,delete_zz_tests.sql}`, `supabase/**`, `public/{file,globe,next,vercel,window}.svg`, `recharts` from `package.json`.

## 6. The config seam

`AcornPosConfig` (master plan §3.4) plus one field the business-day decision needs: `businessDay: { mode: 'calendar' | 'explicit' }` mirrored into `acorn_pos_settings` by the host bootstrap (the SQL row is the source of truth for functions; the TS field only drives copy such as the "day still open" notice). Server singleton in `server/config.ts`; client subset via `<AcornPosProviders config>` → `useAcornPos()`; `core/offline/db.ts` reads `getClientConfig().idbName` lazily.

Literal sites replaced (from the inventory): `db.ts:8`, `sw.js:28,110`, `TablesBoard.tsx:95`, `AuthShell.tsx:17-18` (host), `layout.tsx:12-15,19` (host), `manifest.json` (host), `wrangler.jsonc:4,12` (host), `next.config.ts:6-7` (host), `utils.ts:34`, `history/page.tsx:8`, the three `fmtLbp`, `lib/auth/roles.ts:43` (`'profiles'`), `guard.ts:51` (`/overview`), `sign-out/route.ts:7` (`/login`), `LoginForm.tsx:38` and `reset-password/page.tsx:44` (`/overview` → host's home; host files), `BottomNav.tsx:10-16` (host).

## 7. The business-day model

**State.** `acorn_pos_settings (id smallint primary key check (id = 1), time_zone text not null default 'Asia/Beirut', business_day_mode text not null default 'calendar' check (business_day_mode in ('calendar','explicit')), open_business_date date, updated_at timestamptz default now())`, one row inserted `on conflict do nothing`. A missing row raises `ACORN_POS_SETTINGS_MISSING` (never a silent fallback).

**Helpers.** `acorn_pos_time_zone()`, `acorn_pos_local_date(timestamptz) → date`, `acorn_pos_day_end(date) → timestamptz` (`(p + time '23:59')::timestamp at time zone tz`), and the rule:

```
acorn_pos_business_date(p_at):
  d := acorn_pos_local_date(p_at)
  if mode = 'calendar' then return d
  -- p_at fell inside a day that was still open at that instant: the earliest close
  -- whose closed_at is after p_at, provided that day precedes d
  c := (select business_date from day_closes where closed_at > p_at order by business_date limit 1)
  if c is not null and c < d then return c
  o := open_business_date
  if o is not null and o < d then return o
  return d
```

**Stamping.** A `before insert` trigger `acorn_pos_stamp_business_date()` on `sales` and `tabs` fills `business_date` when null (from `occurred_at` / `opened_at`) and, in explicit mode, sets `open_business_date` when it is null (`update … where id = 1 and open_business_date is null` — the row update is the lock). `ledger_entries.business_date` is copied from the sale by `record_sale`/`amend_sale_tip`, set to `p` by `close_day`/`amend_day_close`, and moved by `amend_sale_date`. `close_day(p)` clears `open_business_date` when `p = open_business_date`.

**Serialisation.** `record_sale` (at entry) and `close_day` (at entry) run `select 1 from acorn_pos_settings where id = 1 for update`. A sale that waited behind a close has `occurred_at` (transaction start, or the client stamp) before `closed_at`, so the closed-interval branch files it on the closed day and the ledger trigger stale-flags that close. One till, so the global serialisation costs nothing.

**`close_day` guards** (both modes unless stated): no open tab with `business_date <= p`; `p <= acorn_pos_local_date(now())` (a Mallool-visible delta: today a future date is accepted); explicit mode: refuse when `open_business_date is not null and open_business_date < p` ("Close <o> first"); a date with no activity may be closed with zeroes.

**`amend_day_close`** stamps `day_closes.amended_at` and leaves `closed_at` untouched (the rule above keys on it).

**Cases** (each is a proof in §13): 00:30 sale before the close → previous day · sale after the close → new local day · late-drained quick sale rung at 00:30, close at 01:00, drain at 01:30 → previous day, that close stale-flagged · same-date sale after a same-date close → that date, stale-flagged (today's Mallool behaviour) · forgotten close spanning two days → all on the open day, closing 09-10 refused until 09-08 is closed · no-trade gap day → closable with zeroes · a backdated new sale (`p_sale.business_date` given) → that date, `open_business_date` untouched · `amend_sale_date` → local date of the new instant, both days' closes stale-flagged · reopened tab re-checked-out → the day at re-checkout time (as Mallool's `now()` today) · calendar mode → local date always, the state column never written · settings row deleted → raises.

**Client side.** `buildPayload` sends `occurredAt: checkout.occurredAt ?? closedAt` so an offline checkout drained late carries its tap instant (Mallool-visible delta; today a drain crossing midnight misfiles the sale). `DayCloseForm` refuses to submit while `useTabSync().queued + useOutbox().queued > 0` ("N items still syncing — wait, then close"); a tab checked out and drained entirely offline otherwise never blocks the close.

**TypeScript.** `currentBusinessDate(sb)` in `core/ledger/service.ts` (`rpc acorn_pos_business_date(now)`); pages pass it down as `businessDate`; `PosClient`/`TablesBoard`/`TabDetailClient` compare the picked date to it, not to the calendar today; `SaleDateEditor` seeds from `sale.businessDate` and caps `max` at the calendar today; `pos-history` groups day and week by `businessDate` (today it groups by the calendar date of `occurredAt`, which would put a 00:30 sale under the wrong day); `stats` keeps `occurred_at` windows; the day-close page shows "Day <date> still open" when `businessDate ≠ calendar.today()`; the POS banner reads `getDayClose(businessDate)`; the cashier re-count gate becomes `canCashierRecount(close, now)` = within 12 hours of `max(closedAt, amendedAt)` (core, pure; replaces the same-calendar-date rule, which would refuse a cashier at 00:40 after closing at 00:30).

## 8. The SQL baseline

Files `20260909000001_acorn_pos_baseline_tables.sql`, `…000002_acorn_pos_baseline_functions.sql`, `…000003_acorn_pos_baseline_triggers_defaults_grants.sql`, all idempotent so a live Mallool can apply them for convergence at Stage 3; `CHECKSUMS` beside them. Sources: the last-link migrations named in the function register (`record_sale` `20260905190000`, `checkout_tab` `20260902152505`, `pay_tab_items` `20260902220000`, `reopen_tab` + clamp `20260829120000`, `sync_tab` `20260825120000`, `amend_sale_date` `20260903100000`, `close_day` `20260814130000`, `amend_day_close` `20260814140000`, `day_expected` + `mark_day_close_stale` `20260807120000`, `amend_sale_tip` `20260731100000`, the three read/aggregate functions `20260731130000`, `list_pos_sales` `20260802100000`), and the table DDL from the migrations (not the `pg_dump`-style `day_closes` block in `schema.sql`).

**File 1 — tables.** In order: `acorn_pos_settings` + its seed row; `acorn_pos_time_zone`, `acorn_pos_local_date` (pure, needed by the backfills); sequences; `menu_sections`; `products` (core columns + `unit_cost_usd numeric check (unit_cost_usd >= 0)`); `sales` (no `order_id`; `id` with no default); `tabs`; the named FK `sales_tab_id_fkey` inside a `do $$ … pg_constraint … $$` guard (Postgres has no `add constraint if not exists`); `tab_items`; `sale_lines`; `ledger_entries`; `day_closes` (+`amended_at`). Then for each new column the same four-step block: `add column if not exists` → backfill where null → `set not null` → `set default`: `sales.channel` (`'quick'`; backfill `'tab' where tab_id is not null`), `sales.business_date` (backfill `acorn_pos_local_date(occurred_at)`), `ledger_entries.business_date` (backfill from the sale when `sale_id` is set, else `acorn_pos_local_date(occurred_at)` — `cash_variance` rows sit at 23:59 local and resolve to their own date), `tabs.business_date` (backfill `acorn_pos_local_date(opened_at)`; default set in file 3). Indexes `if not exists`: `sales(business_date)`, `ledger_entries(business_date, category)`, `tabs(status, business_date)`, `day_closes(closed_at)`, plus the existing ones. `enable row level security` per table (nine statements, no loop). Mallool's `channel = 'external' where order_id is not null` cannot be expressed here (the module does not know `order_id`); it is the first line of Mallool's Stage 3 adoption migration, and the window is closed by database-before-app in one push.

**File 2 — functions** (21; deltas from the Mallool bodies). `list_pos_sales` and `list_quick_sales` change return type, so file 2 `drop function if exists` both before recreating; every other signature is unchanged (no accidental overloads).

| Function | Delta |
|---|---|
| `acorn_pos_day_end(date) → timestamptz` | new |
| `acorn_pos_business_date(timestamptz) → date` | new, per §7 |
| `acorn_pos_stamp_business_date() → trigger` | new, per §7 |
| `acorn_pos_sale_replay_verdict(uuid) → text` | new: `'none' | 'replay' | 'superseded'` (step 3 exposed for host wrappers) |
| `record_sale(jsonb, jsonb)` | settings-row lock at entry; header insert without `order_id`, with `channel` and `business_date = coalesce(p_sale->>'business_date', acorn_pos_business_date(v_at))`; keep the replay verdict, the per-line insert, the ledger revenue (`else` arm) and the tip; drop lines 44–55, 92–103, 113–118, 127–135, 137–142, 145–163, 165–170 of `20260905190000`; ledger rows copy `business_date` |
| `checkout_tab`, `pay_tab_items` | `p_sale := p_sale \|\| '{"channel":"tab"}'` before calling `record_sale`; otherwise verbatim |
| `sync_tab` | verbatim (the trigger stamps the tab) |
| `reopen_tab` | drop lines 135–141 of `20260829120000` (compensating movements); otherwise verbatim |
| `amend_sale_tip` | the rebuilt `tip` row copies `sales.business_date` |
| `amend_sale_date` | also sets `business_date = acorn_pos_local_date(p_occurred_at)` on the sale and its ledger rows |
| `day_expected` | `where business_date = p_business_date` replaces the time-zone cast |
| `close_day` | settings-row lock; open-tab guard on `tabs.business_date <= p`; the §7 guards; variance row `business_date = p`, `occurred_at = acorn_pos_day_end(p)`; clears `open_business_date` when `p` is the open day; keeps `coalesce(p_closed_by, auth.uid())` |
| `amend_day_close` | deletes the old variance by `business_date = v_date and category = 'cash_variance'`; stamps `amended_at`, leaves `closed_at`; variance row as above |
| `mark_day_close_stale` | `old.business_date` / `new.business_date` replace the casts; stays `security definer` |
| `clamp_tab_item_delivered` | verbatim |
| `list_pos_sales(timestamptz, integer)` | returns `+ business_date, channel`; `channel in ('quick','tab')` |
| `list_quick_sales(timestamptz, integer)` | returns `+ business_date`; `channel = 'quick'` replaces `order_id is null` and the tabs anti-join (which mis-filed earlier split payments as quick sales) |
| `sales_revenue_cogs`, `top_products_by_revenue` | verbatim (channel-agnostic, so Mallool's stats are unchanged) |

**File 3 — triggers, defaults, grants.** `drop trigger if exists` + `create trigger` for `tab_items_clamp_delivered`, `ledger_marks_close_stale`, and the two `acorn_pos_stamp_business_date` triggers (`before insert on sales`, `before insert on tabs`); `alter table tabs alter column business_date set default acorn_pos_business_date(now())` (cannot live in file 1: the function needs `day_closes`); for all 21 functions `revoke all … from public, anon, authenticated; grant execute … to service_role`; `alter default privileges in schema public revoke execute on functions from public` as a backstop with the comment that the pairs are the load-bearing lock.

**Mallool-visible deltas** (for the Stage 3 `pg_get_functiondef` diff and the golden replay): `close_day` refuses a future date; `amended_at` instead of a `closed_at` bump; the settings-row lock; `list_quick_sales` no longer shows earlier split payments; `record_sale` requires the settings row; offline checkouts carry their tap instant; the 12-hour cashier re-count window.

## 9. Ports and the client gate

`CostPort = (sb) => Promise<{ unitCost(productId): number }>`; `zeroCostPort`; `columnCostPort(column = 'unit_cost_usd')`. `StockPort = (sb, productIds) => Promise<Map<id, { onHand; reserved }>>`. `recordSale`, `checkoutTab`, `payTabItems` take `ports` as a parameter; `authedRoute` hands `getAcornPos().ports` to handlers.

**The gate inside the client API.** Not every mutator: `payItems` runs *under* its own attempt (`runPayFlow` calls `beginAttempt` and then `api.tabs.payItems`), so gating it would refuse every split payment, and `payProbe` is the read-only resolve half. The shape:

```ts
// src/core/client/api.ts
export const GATED_TAB_MUTATORS = ['update','addItem','updateItem','removeItem','checkout','reopen'] as const
export const UNGATED_TAB_CALLS = {
  list: 'read', open: 'creates the row the gate would read',
  payItems: 'runs under its own attempt — beginAttempt is its gate', payProbe: 'read-only resolve half',
} as const
export type GateRefusal = 'attempt' | 'unreadable' | 'unsynced'
export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: string; status?: number; gate?: GateRefusal }
```

A `gated(tabId, send, { requireClean? })` helper owns the fail-closed 8-second race and answers `{ ok: false, error: ATTEMPT_EDIT_MSG, gate: 'attempt' }` or `GATE_FAIL_CLOSED_MSG` with no `status` (the request never left the device). `checkout` passes `requireClean: true`, so the "unsynced changes" refusal (`UNSYNCED_LOCAL_MSG`) moves into core too, answered from the same read. `TabDetailClient` loses its `gated()` helper and both branches at the eight sites; `run(() => api.tabs.addItem(…))` already surfaces `res.error`. The three messages are exported from `core/offline/tabsStore` and `core/client`.

**Census test** (`src/core/client/api.census.test.ts`): `Object.keys(api.tabs)` must equal `GATED ∪ keys(UNGATED)` — a ninth key with no classification fails with "classify it". With `getLocal` mocked to a row holding an attempt and `fetch` stubbed: every gated call returns `ATTEMPT_EDIT_MSG` and `fetch` is not called (bite: remove the gate from one → `fetch` is called); `payItems` still calls `fetch` (bite: gate it → this assertion fails). `attemptGate.race.test.ts` and `attemptGate.db.test.ts` re-target `gated`; `api.test.ts` gains `fake-indexeddb/auto`.

## 10. Host wiring in DoubleJ

Generated by `npx acorn-pos mount` (28 files): pages under `app/(pos)/` — `pos`, `pos/history`, `pos/tables/[id]`, `day-close`, `stats`, `overview`, `settings/menu-sections`, `products`, `products/new`, `products/[id]`; routes under `app/api/` — the 19 listed in §5 with bracketed paths restored. Host-authored: `app/(pos)/layout.tsx`, `lib/acorn-pos.ts` (`configureAcornPos({ brand: { name: 'DoubleJ', swCacheName: 'doublej', idbName: 'doublej-pos' }, timeZone: 'Asia/Beirut', currencies: { primary: 'usd', secondary: { code: 'lbp', label: 'LL' } }, paths: { home: '/pos', login: '/login' }, auth: { rolesSource: { table: 'profiles', idColumn: 'id', roleColumn: 'role' } }, businessDay: { mode: 'explicit' }, ports: { cost: columnCostPort() } })`), `middleware.ts`, `tests/acorn-pos.contract.test.ts` (the four `assert*` calls). Dangling imports resolved: `AppShell` → `requireSession` + `BottomNav`; `BottomNav` → `cn`, `AppRole` from the package; `auth/confirm` and `SignOutBar` → `createServerSupabaseClient` from `@acorn/pos/server`; `lib/supabase.ts` → `AcornDatabase` type; root layout → `AcornPosProviders`.

## 11. Tooling, templates, docs

`bin/acorn-pos.mjs` (`mount`, `sync`, `--check`, `--force`; reads `src/manifest.ts` and `assets/sw.js`; writes byte-identical migration copies; `--check` exits non-zero on drift, on a missing file, and on an unknown file under a module-owned `app/api/{tabs,sales,day-closes,menu-sections,products}` path). `src/testing/*` wraps the same checks for vitest. Templates rendered on `APP_NAME`, dest dir, plist label, project refs. `templates/host-bootstrap.sql` also sets the module settings row (`update acorn_pos_settings set time_zone = …, business_day_mode = … where id = 1`) so the SQL and `lib/acorn-pos.ts` agree; the contract states that a host writing `ledger_entries` directly must stamp `business_date`. Docs: `contract.md` (from master §3.4 + this plan), `invariants.md` (from `docs/mallool/pos-tabs-invariants-2026-09-01.md` with package paths and the two new rules: channel, business date), `mount-manifest.md`, `migrations.md`, `core-api.md` (the L3/L4 surface).

## 12. Execution sequence

Branch `feature/stage1-acorn-pos` off `development`. `tsc` green at every commit in both workspaces; vitest green at every commit. Two mechanical codemods: pass 1 rewrites host imports of a moved layer to `@acorn/pos/<layer>/…`; pass 2, when a dependent layer moves, rewrites those to relative paths. Times are rough.

| # | Commit | Files | Check | Time |
|---|---|---|---|---|
| S | **Spike** on `spike/packaging` (throwaway) per master §5.1 step 1.0; write-up `docs/acorn-pos-packaging-spike-2026-09-XX.md` committed on the feature branch; the spike branch deleted | root `package.json` reuse, stub package, bare host | the pass criteria; a fail with no fallback stops the stage and reopens sequencing | 2–3 h |
| 0 | **Snapshot** | `git -C Mallool archive 02f8a6d MalloolApp \| tar -x -C DoubleJ --strip-components=1`; delete `DoubleJ/package-lock.json`; root `npm install` | `tsc` in `DoubleJ/` green against the root `node_modules` | 20 min |
| 1 | **Whitelist, batch 1** | delete bakery route groups and bakery `app/api/**`; prune `lib/api/client.ts` to POS entries and `lib/types.ts` to POS tables; rewrite `lib/auth/routeGates.test.ts` in the same commit (owner-only `menu-sections`, `products`, `sales/[id]/date`; must-stay-open `sales/route.ts`, `sales/[id]/tip`, `tabs`, `day-closes/route.ts`; `files.length >= 19`) | `tsc`, vitest | 1 h |
| 2 | **Whitelist, batch 2** | `lib/domain/{orders,production,inventory}`, `products/{bom,cost}` + tests, `lib/pricing` + test, `lib/queries/*` except `reference`, `lib/services`, validators except `menuSections`, hooks, pickers, `supabase/**`, python scripts, SVG leftovers; `recharts` | `grep -riE "bread\|recipe\|flour\|\bbake" DoubleJ/app DoubleJ/lib` empty; `tsc`, vitest | 1 h |
| 3 | **Package skeleton** | `Acorn/packages/pos/{package.json, tsconfig.json, vitest.config.ts, eslint.config.mjs}`, root `tsconfig.base.json`, DoubleJ `next.config.ts` `transpilePackages` + `outputFileTracingRoot` | `npm run typecheck -w @acorn/pos` on an empty `src` | 1 h |
| 4 | **core** | `git mv` `lib/domain/{tabs,ledger,money,products}` → `src/core/*`; `lib/queries/reference.ts` (`listMenuSections`) + `lib/validators/menuSections.ts` → `src/core/menu`; `lib/features/pos/offline/**` → `src/core/offline`; `pos/tables/{payment,dbError,attemptGate}.ts`, `pos/{oversell,menuGroups}.ts`, `writeBatch.ts` → `src/core/flows` (+ `attemptGate` under `core/client`); `lib/api/client.ts` → `src/core/client/api.ts` (moved as is; the gate arrives in commit 12); `lib/types.ts` → `src/core/types.ts`; `lib/utils.ts` split: money formatting → `core/money/format.ts`, calendar → `core/calendar/index.ts` (still a Beirut literal until commit 10), `cn` → host `lib/cn.ts` for now; `lib/auth/transientAuth.ts` → `core/client`; tests move beside sources; `vi.mock` specifiers rewritten; host imports → `@acorn/pos/core/…`; host `lib/boundaries.test.ts` deleted, package `src/boundaries.test.ts` added | package vitest runs the ≈30 POS suites; `grep -rn "from 'react'\|next/" src/core` empty; `tsc` both | 1 day |
| 5 | **server** | `lib/api/handlers.ts` → `src/server/authedRoute.ts`; `lib/auth/{roles,guard}` → `src/server/auth/*` (+ `roles.test.ts`); `lib/supabase-{server,admin}.ts` → `src/server/supabase.ts`; `import 'server-only'` on every entry; `src/server/config.ts` stub; host `AppShell`, `SignOutBar`, `auth/confirm`, `middleware.ts` import `@acorn/pos/server` | `tsc` both; package vitest | half a day |
| 6 | **react** | providers, `useEngineState`, `SyncBanners`, `RegisterSW`, `PosHome`, `PosClient`, `MenuPicker`, `SyncPill`, `SaleDateEditor`, `usePosBack` (+`'use client'`), `menuPalette`, `TablesBoard`, `PaymentFields`, `usePayment`, `TabDetailClient`, `DayCloseForm`, `RecountForm`, `MenuSectionList`, `ProductForm`, `SignOutBar` → `src/react/**`; `AcornPosProviders`; `cn` → `react/cn.ts`; host root layout imports the providers | `tsc` both | half a day |
| 7 | **pages** | the 7 `page.tsx` → `src/pages/*.tsx` (bracket-free); host `app/(pos)/**/page.tsx` become 2-line re-exports; host `app/(pos)/layout.tsx` | `next build` in `DoubleJ/` | half a day |
| 8 | **api** | 19 `route.ts` → `src/api/**` (`[id]` → `by-id`); host route files become 2-line re-exports; `routeGates.test.ts` moves into the package (walks `src/api`; marker `todayInBeirut()` until commit 10) | `tsc`; package vitest; `next build` | half a day |
| 9 | **host wiring** | `src/middleware.ts` (`createAuthMiddleware`, `MIDDLEWARE_MATCHER`), `src/manifest.ts` (`ROUTE_MANIFEST`), host `lib/acorn-pos.ts`, `globals.css` `@source`, `middleware.ts` from the helper | the spike's checks re-run: `next build`, `opennextjs-cloudflare build`, `wrangler dev` + curl | half a day |
| 10 | **config seam + calendar + money** | `core/config`, `server/config.ts`, `createBusinessCalendar(timeZone)`, `canCashierRecount`, `formatLbp`, `windowLockMessage(brand)`, `db.ts` idbName, `assets/sw.js` template, `currencies.secondary` gating; the `routeGates` marker → `canCashierRecount(`; `dbError.test.ts` fixture brand; the two lock mocks → `'pos-tab-sync'` | `grep -rn "Beirut\|mallool" src` shows only the documented default in `core/config`; `config.test.ts`, `calendar.test.ts` green | 1 day |
| 11 | **ports + channel + business day (TS)** | `CostPort`/`StockPort`; `recordSale`, `checkoutTab`, `payTabItems` take `ports`; `authedRoute` passes them; `recordSaleSchema` (`channel`, `businessDate?`, no `orderId`); `currentBusinessDate`; `listPosSales` returns `businessDate`; `buildPayload` tap instant; `DayCloseForm` queued guard; pages and components on `businessDate`; `pos-history` grouping; `oversell` without `cost_class` | service tests updated and green; `tabSync.test.ts` gains the `occurredAt` case | 1 day |
| 12 | **gate into core** | `gated()` in `core/client/api.ts`; `GATED_TAB_MUTATORS` / `UNGATED_TAB_CALLS`; `TabDetailClient` sites collapsed; `UNSYNCED_LOCAL_MSG`; census test | census test bites both ways | half a day |
| 13 | **baseline migrations** | the three files + `CHECKSUMS`; `supabase init` in the package (its own `config.toml`) | `scripts/db-proofs.sh` applies from empty and again | 1 day |
| 14 | **proofs** | `scripts/db-proofs.sh`, `supabase/proofs/01…14_*.sql` | all green; proof 15 (the race) run once by hand and recorded | 1 day |
| 15 | **CLI + testing exports** | `bin/acorn-pos.mjs`, `src/testing/*`, `migrationsChecksum.test.ts`, host `tests/acorn-pos.contract.test.ts`; regenerate the host mount files with `mount` (byte-identical to the hand-written ones from commits 7–8) | `mount --check` and `sync --check` fail on a deleted or edited file and pass after `mount`/`sync` | half a day |
| 16 | **templates** | `templates/*` rendered for `doublej`; host `scripts/*` replaced by the rendered copies | rendered without hand edits; `bash -n` on each script | 2 h |
| 17 | **docs + debt** | package `docs/*`, `Acorn/DEBT.md` inherited items, `docs/acorn-pos-contract-2026-09-XX.md` | present; each DEBT line carries a reason | half a day |
| 18 | **review round(s)**, then `git merge --no-ff feature/stage1-acorn-pos` into `development` | `Acorn/REVIEW-LOG.md`, `DoubleJ/REVIEW-LOG.md` | one line per round, reported verbatim | Marwan's call |

Roughly 9–10 working days plus the spike. Steps 2.1–2.3 of the master plan (DoubleJ Supabase projects, env files, backup script) can start any time after commit 9.

## 13. Test-infra honesty and verification

**vitest (Node, `fake-indexeddb`)** — runs on every commit: the ≈30 moved suites (each family bite-checked once after the move by reverting one fix); new `calendar.test.ts` (every Beirut DST assertion from `lib/utils.test.ts` against `createBusinessCalendar('Asia/Beirut')`, plus `canCashierRecount`), `format.test.ts`, `config.test.ts` (unconfigured singleton throws; `secondary` absent hides LBP — pure helper), `boundaries.test.ts` (bite: `react` imported from `core/tabs/totals.ts`; `next/headers` from a `react` file), `routeGates.test.ts` (bite: drop `role: 'owner'` from `api/products/index.ts`), the census test (bites both ways), `manifest.test.ts` (every `src/pages/*` and `src/api/**` file appears in `ROUTE_MANIFEST` and vice versa), `migrationsChecksum.test.ts` (bite: edit a shipped byte), `tabSync.test.ts` `occurredAt` case (bite: revert the `buildPayload` change).

**SQL proofs** — `Acorn/packages/pos/scripts/db-proofs.sh`: `supabase start` (local stack, Docker), `supabase db reset` (applies the three baseline files from empty), then `psql -v ON_ERROR_STOP=1 -f` each baseline file **again** (idempotency), then each `supabase/proofs/NN_*.sql` wrapped in `begin; … rollback;` with `do $$ … assert … $$` blocks, then `supabase stop --no-backup`. Roughly a minute per run; not wired into `npm test` (Docker dependency) but run before every commit that touches SQL and recorded in the commit message.

| # | Proof | Asserts |
|---|---|---|
| 01 | baseline twice | second apply: zero errors; 21 names in `pg_proc`, one overload each |
| 02 | privileges | `set local role authenticated` → `record_sale` raises 42501 and `select from sales` raises (RLS, zero policies); `service_role` succeeds; `pg_default_acl` shows the backstop |
| 03 | idempotent replay | same `p_sale.id` twice → one `sales` row, one ledger row, the second call returns the id |
| 04 | `SALE_SUPERSEDED` | checkout → `reopen_tab` → replay the id → `P0001 SALE_SUPERSEDED`; `acorn_pos_sale_replay_verdict` = `'superseded'` |
| 05 | `TAB_CHANGED` | `checkout_tab` with a stale `(tab_item_id, qty)` set raises; the tab stays open |
| 06 | pay retry guard | `pay_tab_items` with the same id twice → one sale; after a reopen the same id raises |
| 07 | close guards | open tab on `p` → refuse; open tab on `p+1` → allowed; future date → refuse (both modes); explicit mode with `open_business_date < p` → refuse; closing the open day clears the state |
| 08 | per-currency variance | LBP counted without a rate → refuse; USD 0 + LBP ≠ 0 → note required; the `cash_variance` row has `business_date = p`, `occurred_at = acorn_pos_day_end(p)` |
| 09 | amend replaces | two amends → exactly one `cash_variance` row; `closed_at` unchanged, `amended_at` set; `stale_at` cleared; `reviewed_*` null |
| 10 | stale trigger | sale after close → `stale_at`; `amend_sale_date` across two closed days → both stale; a `cash_variance` insert does not stale |
| 11 | business date, calendar mode | DST: `2026-03-28T22:30Z` → `2026-03-29`; `2026-10-24T21:30Z` → `2026-10-25`; `open_business_date` never written |
| 12 | business date, explicit mode | every case in §7, including the late drain (`closed_at > p_at`), the forgotten close spanning two days, the gap day, the backdated new sale, and the deleted settings row |
| 13 | channel filters | quick, tab and external rows: `list_quick_sales` = quick only; `list_pos_sales` = quick + tab with `business_date`/`channel`; `sales_revenue_cogs` counts all three |
| 14 | convergence shape | a scratch DB pre-seeded with the pre-baseline Mallool columns and rows near midnight → baseline → `business_date` = the local calendar date for every row, never `current_date`; `channel` = `'tab'` where `tab_id` is set |
| 15 | sale/close race | two `psql` sessions: A holds the settings lock in a sale; B's `close_day` waits (`pg_locks`); A commits; B's close is stale-flagged. By hand, once, recorded in `docs/migrations.md` |

**Host** — `tests/acorn-pos.contract.test.ts` (the four `assert*`); `next build`; `opennextjs-cloudflare build`; `wrangler dev` + `curl` of every mounted route (401 JSON on `/api/*`, 307/303 to `/login` on pages). No database exists yet, so nothing beyond the auth guard is exercised in the host.

**Cannot be proven in Stage 1**: any end-to-end sale (Stage 2's database); PostgREST schema-cache behaviour after a push; the TypeScript error partition against a real Postgres (vitest mocks `error.code`); the client tap-instant stamping on a device (vitest covers the pure part); the service worker, PWA install and the 30-second Worker grace; the Stage 3 golden replay (needs Mallool data on Mallool's project).

## 14. Open questions

1. **Cashier re-count window**: 12 hours after the close or last amendment (assumed). Keep, or a different number?
2. **`close_day` refusing a future date in both modes**: accept this Mallool-visible delta now (assumed yes), or keep explicit-mode only?
3. **Offline checkouts carrying their tap instant**: accept for Mallool too at Stage 3 (assumed yes; it fixes a real misfiling), or keep Mallool's server-stamp behaviour behind the mode switch?
4. **Review cadence**: one review round on the whole branch before the `--no-ff` merge, or a round after commit 9 (the move) and another after commit 17? Assumed: one round at the end, more on request.
5. **Spike date in the write-up filename**: dated the day it runs (assumed).

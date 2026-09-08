Approved 2026-09-08 by Marwan. Working copy of the plan; the file in `~/.claude/plans/` was the draft.

# Acorn POS extraction and the DoubleJ host — plan (2026-09-08)

Source of truth read: Mallool at `development` = `main` = `02f8a6d` (tag `v0.2.0`, `feature/tab-delivery` merged). All 76 migration files, `schema.sql`, `seed.sql`, every `lib/`, `app/`, `components/` file the POS touches, all seven named docs plus `assessment-2026-07-14.md`, `DEBT.md`, `REVIEW-LOG.md`, `MalloolApp/README.md`, and all 22 Mallool memory files. Nothing in Mallool was modified.

On approval only **Stage 0** runs (§5.0). Stages 1–3 wait for an explicit go.

---

## 1. Summary

1. The POS is extractable and worth extracting: 16 review rounds, 37 test files, and an invariants contract are the asset; a fresh POS would re-find those 35 majors.
2. The first module is bigger than "POS": **Acorn POS = tabs + quick sale + sales + ledger + day-close + menu catalog + money.** Customers, demand, inventory, production, and the cost model stay out.
3. Three seams couple the POS to the bakery, all in known places: per-line COGS (`lib/domain/products/cost.ts`), the inventory decrement inside `record_sale`, and the order-handover branch inside `record_sale`. Each becomes a port; DoubleJ implements none of them.
4. Mallool's 68 migrations are **not** a reusable schema: the chain does not replay from an empty database. Acorn ships a fresh baseline built from the net schema; Mallool adopts it later.
5. Sequencing: **extract through DoubleJ** — snapshot Mallool into the workspace, move the POS into the package, and the stripped remainder *is* the DoubleJ host. One pass, DoubleJ live at its end. Not module-in-a-vacuum, not a plain fork.
6. Topology: **one git repo at `Grove/`, npm workspaces**, `Acorn/packages/pos` = `@acorn/pos`, `DoubleJ/` = the host app. Mallool consumes a vendored `npm pack` tarball at Stage 3 (recommended; alternatives listed), because npm cannot install a git dependency from a subdirectory.
7. A packaging **spike** (2–3 h) gates Stage 1: Server Components, `'use client'` components, and route handlers re-exported from a workspace package must build under `next build` + OpenNext. Fallback is a plain fork for DoubleJ.
8. "Mallool behaves identically" is the hardest stage, not a formality: it needs a golden replay test for the decomposed `record_sale`, an adoption migration on a live database, and preserved storage names (`mallool-pos`, manifest `id`).
9. A restaurant fits the core (tabs, split bills, tips, comps, USD/LBP, day-close, offline). It does not fit **one device / one seller**, cash-only, no modifiers, no kitchen tickets, and "closes before midnight" — the owner conversation must settle the first of those before Stage 2.
10. Thirteen open questions at the end; none block Stage 0.

---

## 2. Challenge points — the seven starting ideas

| # | Idea | Verdict | Evidence | What changes in the plan |
|---|---|---|---|---|
| 1 | Extract Acorn POS first, build DoubleJ on it, then Mallool | **Partly disagree** | DoubleJ needs *none* of the three bakery ports, Mallool needs *all three*; only with both hosts in view are the seams visible. Mallool's own ADR (`architecture-modularity-2026-07-15.md` §Revisit triggers) says: extract when the second deployable is concrete, not before. A module built alone abstracts the wrong things. | Stages 1 and 2 run as **one pass**: the module is carved out of a Mallool snapshot with DoubleJ as the harness; DoubleJ's smoke test is the module's first acceptance. Mallool stays last. |
| 2 | Mallool's code is the right starting point, not a fresh POS | **Agree, strongly** | Hardened money path: `record_sale` rewritten 9 times, `checkout_tab` 4, `pay_tab_items` 4; 2,200 test lines on the offline store alone; a written contract (`pos-tabs-invariants-2026-09-01.md`). The POS UI carries **zero** user-visible bakery nouns (only three comments say "baker"). | "Starting point" ≠ "as-is": fresh schema baseline, `record_sale` decomposed, config externalised (timezone, currencies, storage names, brand). |
| 3 | "POS" is the right first module boundary | **Disagree as stated — the module is bigger** | Tabs *are* the POS. The ledger's only writers are `record_sale`/`checkout_tab`/`pay_tab_items`/`amend_sale_tip`/`reopen_tab`/`close_day` — all POS. Day-close cannot be separated: `close_day` refuses on open tabs, `/pos` reads today's close for its banner, `amend_sale_date` stale-flags closes. `sale_lines.product_id` FKs `products`, so a catalog is required. `money` is 20 lines. | Acorn POS = tabs + sales + `ledger_entries` + `day_closes` + `menu_sections` + `products` (core columns) + money. Structured as subpath exports (`@acorn/pos/ledger`, `/tabs`, `/catalog`, `/money`) so a later Ledger split is a `package.json` change. Split trigger: a second ledger writer (Mallool Phase B expenses). |
| 4 | Mallool can consume Acorn POS and run exactly as today | **Agree, with five conditions** | (a) Mallool implements the cost port, the two inventory triggers, and a `record_handover` wrapper; (b) the decomposed `record_sale` must be proven equivalent to v9 by a golden replay; (c) Mallool's DB is live — it applies the idempotent baseline for convergence plus an **adoption** migration; (d) `CLAUDE.md`'s "one repo, one app, no workspaces" must be amended; (e) storage identities must survive: IndexedDB `mallool-pos` (queued offline sales live there), SW cache prefix, manifest `id: /pos/tables` (every installed till). | The module contract takes `brand.idbName` and `brand.swCacheName` from host config from day one, and the manifest stays a host file. Stage 3 gets explicit prerequisites and an acceptance suite (§7). |
| 5 | Mallool's schema and 68 migrations are reusable as the module's schema | **Disagree** | Migration #1 (`20260520000000`) does `alter table breads …`; `customers`, `orders`, `recipes`, `ingredients`, `additional_costs` and seven more are **never created by any migration** — they came from `schema.sql` by hand. The chain fails on file one against an empty project. It also carries Mallool-only backfills, a menu seed by exact product name, a `profiles` backfill from `auth.users`, an `auth.users` trigger, and catalog-loop privilege scripts that provably did not hold (`20260831120000`). `schema.sql` is a hand mirror that drifted twice. | Reusable: the **net** shape of the 8 POS tables and the **current** bodies of 15 functions (taken from each chain's last migration, cross-checked against `schema.sql`, and — MANUAL — diffed against `pg_get_functiondef` on Mallool dev). Reshaped into a baseline the module owns, with `'Asia/Beirut'` and `('usd','lbp')` parameterised. |
| 6 | One workspace, two subprojects; decide git layout | **Agree; decided: one repo at `Grove/`, npm workspaces** | DoubleJ and Acorn change in lockstep for months; a workspace link propagates a fix with no publish step. No CI, one developer: per-subproject repos are the cost Mallool's ADR rejected. npm 11 is installed and is what Mallool uses; pnpm is not installed. | Root `package.json` with `workspaces: ["Acorn/packages/*", "DoubleJ"]`. **npm cannot install a git dependency from a subdirectory**, so Mallool cannot point at the monorepo directly; options at Stage 3: an `npm pack` tarball vendored in Mallool (recommended), Mallool joining the workspace, or GitHub Packages. Nothing in Stage 0 forecloses any of them. |
| 7 | A bakery POS is a good fit for a restaurant | **Partly agree: core yes, service model no** | Fits: table tabs, per-unit delivery tracking, split-by-items, tips, comps/$0 lines, USD/LBP, day-close, offline, owner/cashier. Does not fit: **one device / one seller** (`sync_tab` whole-set replace + `hydrateTabs` skipping dirty tabs — a second writing device deletes the first's work), cash-only, no modifiers, no kitchen tickets, no tax/service charge, business date assumes closing before midnight. | Appendix §8 for the owner conversation. One question must be answered **before Stage 2**: does DoubleJ need a second till or kitchen screen at launch? If yes, the plan must budget a sync-engine step Mallool never needed. |
| 8 | *(added by Marwan on review)* UI and logic decoupled: a host may take Acorn POS's UI, or only its core and build its own UI | **Agree, with two conditions** | The code is already shaped for it: sixteen rounds moved every money rule *out* of components into pure modules (`payment.ts`, `tabValidity`/`buildSendable`, `attemptGate`, `failedExit`, `sanitizeItem`), and the offline engine is framework-free — module-level listeners, plain drain functions, and 2,200 test lines that run in Node with no React. What is React-bound is orchestration only: `TablesBoard`'s boot/reconcile effects, `usePayment`, the providers, `useEngineState`. Route handlers and domain services never import React. | Four layers with an enforced direction: `core` (domain + offline engine + client API + pure flows) → `server` (config, supabase factories, `authedRoute`, route handlers) → `react` (hooks, providers, components) → `pages`. Ports are **parameters** of core functions, not singleton reads, so a data-only host can call them. Conditions: **(1) the core owns every invariant gate** — `attemptGate` moves inside the client API's mutators, `failedExit`/`tabValidity` are core selectors — so a host-written UI cannot reintroduce the round-14/15/19/23 majors by forgetting a gate; **(2) no speculative headless API** — the core's public surface is exactly what the module's own UI needs, exported and documented, and promised stable only once a second UI consumer exists. Integration levels L1–L4 in §3.4; lint + boundary test enforce the direction (§5.1 step 1.3). |

Marwan confirmed #1, #3 and #5 and added #8 on 2026-09-08.

---

## 3. Findings

### 3.1 Dependency map — screens → feature → domain → DB

Sizes (source lines, tests separate): `lib/features/pos` 2,300 + 2,200 tests · `lib/domain/tabs` 741 + 324 · `lib/domain/ledger` 519 + 183 · `lib/domain/money` 20 · `lib/domain/products/cost.ts` 143 · `app/(pos)/pos` 3,495 incl. tests (`TablesBoard.tsx` 928, `TabDetailClient.tsx` 606) · `app/(finance)` 490 · POS-needed `components/` ≈ 350 of 865. Total extraction ≈ 6,500 source + 3,000 test lines, 8 tables, 15 functions, 2 triggers.

| Screen (route) | UI files | Feature layer | Domain | Tables / RPCs |
|---|---|---|---|---|
| `/pos` board + quick sale | `pos/page.tsx` (server), `PosHome`, `PosClient`, `tables/TablesBoard`, `MenuPicker`, `SyncPill`, `PaymentFields`, `usePayment`, `payment.ts`, `attemptGate.ts`, `dbError.ts`, `oversell.ts`, `menuGroups.ts`, `menuPalette.ts`, `usePosBack.ts` | `offline/{tabsStore, tabSync, sync, outbox, db, net, lock, drainEngine, conflicts, types, translate*}`, `ui/writeBatch` | `tabs/*`, `ledger/{schema,service}`, `money`, `products/cost` (COGS), **reads** `inventory/movements.onHandMap`, `orders/service.demandByProduct` (oversell warning only) | `products`, `menu_sections`, `tabs`, `tab_items`, `sales`, `sale_lines`, `ledger_entries`, `day_closes`, view `product_stock`; RPC `record_sale`, `sync_tab`, `checkout_tab`, `pay_tab_items`, `list_pos_sales`, `open_demand_by_product`. IndexedDB `mallool-pos` v3 (`outbox`, `tabs`, `reference`). |
| `/pos/tables/[id]` bill | `[id]/page.tsx`, `TabDetailClient`, `SaleDateEditor` | `attemptGate` | `tabs/service` (`getTab`, `listTabSales`, `checkoutTab`, `payTabItems`, `probePayment`, `reopenTab`) | `tabs`, `tab_items`, `products`, `sales`, `sale_lines`; RPC `checkout_tab`, `pay_tab_items`, `reopen_tab`, `amend_sale_tip`, `amend_sale_date` |
| `/pos/history` | `history/page.tsx`, `SaleDateEditor` | — | `ledger/service.listPosSales` | RPC `list_pos_sales`; `tabs` |
| `/day-close` | `day-close/page.tsx`, `DayCloseForm`, `RecountForm` | — | `ledger/{dayClose (pure), service}` | `day_closes`, `tabs`; RPC `day_expected`, `close_day`, `amend_day_close` |
| `/stats` (owner) | `stats/page.tsx` | — | `ledger/service` | RPC `sales_revenue_cogs`, `top_products_by_revenue` |
| `/overview` | `overview/page.tsx`, `SignOutBar` | — | `ledger/service` **+ bakery** (`production/reconcile`, `orders/service`) | mixed — POS revenue plus to-bake and open orders |
| `/settings/menu-sections`, `/products` | `MenuSectionList`, `ProductForm` (bakery-contaminated: cost class, recipe, BOM) | — | `products/service`, `validators/menuSections` | `menu_sections`, `products`, `product_bom`; RPC `create_product`, `replace_product_bom` |
| `/demand/**` | `demand/*` | — | `orders/*` | `orders`, `order_items`, `customers`, `customer_subscriptions` — handover calls `POST /api/sales` with `orderId` |
| `/receipts/**` | `receipts/*` | — | `services/receipts`, `queries/receipts` | `receipts`, `receipt_items`, `stores`, `ingredients` — **supplier purchase bills, not customer receipts** |
| Cross-cutting | `app/layout.tsx` → `RegisterSW`, `OutboxProvider`, `TabSyncProvider`, `SyncBanners`; route-group layouts → `AppShell` → `BottomNav`; `middleware.ts` | `drainEngine` (15 s poll, `online` events, Web Locks) | `lib/api/{handlers (authedRoute), client}`, `lib/auth/{roles, guard, transientAuth}`, `lib/supabase{,-server,-admin}`, `lib/utils` (money + Beirut calendar), `lib/types` | `profiles`; every data call through the **service-role** client; RLS has **zero policies**; every function `revoke … from public, anon, authenticated; grant … to service_role` |

**API routes the POS depends on** (all `authedRoute`, role gate in TypeScript): `GET/POST /api/tabs`, `POST /api/tabs/sync`, `PATCH /api/tabs/[id]`, `POST …/checkout`, `POST …/items`, `PATCH|DELETE …/items/[itemId]`, `POST …/pay`, `GET …/payments/[saleId]`, `POST …/reopen`, `POST /api/sales`, `PATCH /api/sales/[id]/tip`, `PATCH /api/sales/[id]/date` (owner), `POST /api/day-closes`, `PATCH /api/day-closes/[id]` (in-handler gate), `POST /api/menu-sections`, `PATCH …/[id]` (owner), `POST /api/products`, `PATCH|DELETE …/[id]` (owner), `POST /api/sign-out`, `GET /auth/confirm`. Locked by `lib/auth/routeGates.test.ts`.

**Postgres objects, net** (after all 68 migrations; source: schema agent + `schema.sql`):
- Tables: `tabs`, `tab_items`, `sales` (client-minted `id`, no default), `sale_lines` (frozen `unit_cost_usd`), `ledger_entries` (`category` free text: `sale_revenue`, `tip`, `cash_variance`), `day_closes`, `menu_sections`, `products`. Mutual FK `sales.tab_id ⇄ tabs.sale_id` (two-step create).
- Functions: `record_sale`(v9), `checkout_tab`, `pay_tab_items`, `reopen_tab`, `sync_tab`, `amend_sale_tip`, `amend_sale_date`, `clamp_tab_item_delivered`, `sales_revenue_cogs`, `top_products_by_revenue`, `list_quick_sales`, `list_pos_sales`, `day_expected`, `close_day`, `amend_day_close`. `is_owner()` exists but is **dead** (its only policy was dropped).
- Triggers: `tab_items_clamp_delivered` BEFORE on `tab_items`; `ledger_marks_close_stale` AFTER on `ledger_entries`; `on_auth_user_created` on **`auth.users`** (host territory).
- Hard-coded: `'Asia/Beirut'` in `day_expected`, `close_day`, `amend_day_close`, `mark_day_close_stale`, and `lib/utils.ts`; `('usd','lbp')` CHECKs on `sales`, `ledger_entries` and in 20+ TS sites; no exchange-rate table (rate captured per row).
- Money model: `numeric`, USD-canonical, `amount_original` set only for LBP; per-currency day-close columns.
- **No store/location dimension anywhere.** `stores` = suppliers. `day_closes.business_date` is globally unique.

### 3.2 Disposition table

Buckets: **Acorn** (the module) · **Host** (each host supplies; M = Mallool, D = DoubleJ) · **Mallool** (stays there) · **Drop**.

**Route groups and pages**

| Item | Bucket | Reason |
|---|---|---|
| `app/layout.tsx` (fonts, metadata, providers) | Host — M: today's; D: new, mounts `<AcornPosProviders>` | Branding + provider mount are host's |
| `app/page.tsx` redirect | Host | Landing choice is host's |
| `app/globals.css` | Host, imports module CSS (`.no-scrollbar`) | Tailwind v4 host-owned; one POS utility travels with the module |
| `middleware.ts` | Host, built from `@acorn/pos/middleware` helper | Edge guard is host's; the offline-vs-signed-out rule and the 401-JSON-for-API rule are the module's |
| `(auth)/{login, forgot-password, reset-password, auth/confirm}`, `AuthShell` | Acorn (optional exports) — D: uses; M: keeps its own until Stage 3 | Generic Supabase token-hash flow; brand via config |
| `(pos)/pos/**` | Acorn | The POS |
| `(pos)/demand/**` | Mallool | Bakery pre-order board (misfiled in `(pos)`) |
| `(finance)/day-close/**` | Acorn | Inseparable from selling (§3.3) |
| `(protected)/overview` | Host — M: current mixed page; D: module's minimal `PosOverview` (today's revenue, open tabs, close status, sign-out) | Mallool's mixes to-bake and open orders |
| `(protected)/stats` | Acorn | 100 % sales-derived |
| `(protected)/receipts/**` | Mallool | Supplier bills → ingredient cost model |
| `(protected)/settings/page.tsx` (card index) | Host, composes module's card list + its own | Card set is host-specific |
| `settings/menu-sections` | Acorn | POS catalog |
| `(catalog)/products/**` | Acorn ships a simple form (name, section, price, visible, `cost_usd`); M overrides with its cost-class/BOM form | The form is bakery-contaminated; the table core is POS |
| `settings/{recipes, flour-compositions, ingredients, additional-costs, customers, stores}` | Mallool | Cost model, customers, suppliers |
| `(production)/**` | Mallool | Bakes, stock |

**`lib/` modules**

| Item | Bucket | Reason |
|---|---|---|
| `lib/features/pos/**` | Acorn | Offline store, drains, outbox |
| `lib/domain/tabs`, `lib/domain/ledger`, `lib/domain/money` | Acorn | The spine the POS writes |
| `lib/domain/products/cost.ts` (+ `lib/pricing.ts`) | Host via **CostPort** — M: this file; D: default port reading `products.cost_usd` | The bakery seam |
| `lib/domain/products/service.ts`, `schema.ts`, `types.ts` | Split: Acorn simple catalog service; M keeps extended (cost class, BOM) | Two write paths, one table core |
| `lib/domain/products/bom.ts` | Mallool | BOM |
| `lib/domain/inventory/**` | Host via **StockPort** — M: this file; D: none | Production-fed pool |
| `lib/domain/orders/**` | Mallool (M's StockPort.reserved wraps `demandByProduct`) | Demand |
| `lib/domain/production/**` | Mallool | Bakes |
| `lib/api/handlers.ts` (`authedRoute`), `lib/api/client.ts` | Acorn (client: POS endpoints; M extends) | The one choke point |
| `lib/auth/{roles, guard, transientAuth}` | Acorn; roles table name from config | Fail-closed, 3-state lookup, offline-tolerant |
| `lib/supabase.ts`, `-server.ts`, `-admin.ts` | Acorn | Same env var names in both hosts |
| `lib/utils.ts` | Split: money/date formatting → Acorn; `TZ` → config; `formatGrams` → Mallool | |
| `lib/types.ts` | Split: module ships types for its tables; hosts regenerate theirs | Currently stale (`tabs` untyped) |
| `lib/queries/reference.ts` | Split: `listMenuSections` → Acorn; rest Mallool | |
| `lib/queries/{customers, overview, receipts}`, `lib/services/receipts.ts`, `lib/hooks/*`, `lib/validators/*` except `menuSections` | Mallool | |
| `lib/validators/menuSections.ts` | Acorn | |
| `eslint.config.mjs` boundary rules + `lib/boundaries.test.ts` | Acorn (adapted to package layout) **and** each host (its own) | Flat-config replace hazard is pinned by the test |
| `lib/auth/routeGates.test.ts` | Acorn, adapted to the mount manifest | Locks gates both directions |

**`components/`**

| Item | Bucket | Reason |
|---|---|---|
| `OutboxProvider`, `TabSyncProvider`, `SyncBanners`, `useEngineState`, `RegisterSW` | Acorn (`<AcornPosProviders>`) | POS runtime |
| `SignOutBar` | Acorn | Cashier must be able to sign out |
| `AppShell`, `BottomNav` | Host; module exports `posNavEntries` | Nav entries and chrome are host's |
| `EntityPicker`, `CustomerPicker`, `IngredientPicker`, `StorePicker`, `ProductPicker`, `KindChip`, `ProductCostCard` | Mallool | Not POS dependencies |

**API routes** — Acorn: `tabs/**`, `sales/**`, `day-closes/**`, `menu-sections/**`, `products/**` (simple), `sign-out`, `auth/confirm`. Mallool: `demand/**`, `production/**`, `inventory/adjustments`, `recipes/**`, `flour-compositions/**`, `ingredients/**`, `additional-costs/**`, `receipts/**`, `customers/**`, `customer-subscriptions/**`, `stores/**`.

**DB objects**

| Item | Bucket | Reason |
|---|---|---|
| `tabs`, `tab_items`, `sales`, `sale_lines`, `ledger_entries`, `day_closes`, `menu_sections`, `products` (core: `id, code, name, section_id, retail_price, cost_usd, menu_visible, archived_at, created_at`) + `menu_sections_code_seq`, `products_code_seq` + their indexes | Acorn baseline | |
| `products.{cost_class, recipe_id, flour_composition_id, buy_price_usd, labor_cost_usd}`, `products_class_shape`, `product_bom`, `product_movements`, view `product_stock` | Mallool (host migration `alter table products add column …`) | Bakery cost/inventory |
| `sales.order_id` (+ FK to `orders`) | Mallool (host migration) | Handover |
| new `sales.channel text check in ('quick','tab','external')` | Acorn | Replaces `order_id is null` filters in `list_pos_sales`/`list_quick_sales` |
| `profiles`, enum `user_role`, `handle_new_user()`, trigger `on_auth_user_created` | Host — shipped by Acorn as `templates/host-bootstrap.sql` | Auth is host's; module must not touch `auth.*` |
| `is_owner()` | Drop | Dead since `deny_by_default` |
| `record_sale` | Acorn, **decomposed** (§3.3); M adds `record_handover` | |
| `checkout_tab`, `pay_tab_items`, `reopen_tab`, `sync_tab`, `amend_sale_tip`, `amend_sale_date`, `clamp_tab_item_delivered`, `sales_revenue_cogs`, `top_products_by_revenue`, `list_quick_sales`, `list_pos_sales`, `day_expected`, `close_day`, `amend_day_close`, `mark_day_close_stale` + both triggers | Acorn; `'Asia/Beirut'` read from `acorn_pos_settings.time_zone` | |
| new `acorn_pos_settings` (one row: `time_zone`), new `acorn_pos_sale_replay_verdict(uuid) → 'fresh'|'replay'|'superseded'` | Acorn | Time zone as data, not a literal; the replay verdict exported so a host wrapper composes it in the right order |
| new Mallool triggers: `after insert on sale_lines` (draw stock when `channel in ('quick','tab')` and the product is `produced`) and `after update of superseded_at on sales` (compensating movements on reopen) | Mallool (host migration) | Host-owned triggers on module tables survive module upgrades; a module-owned overridable function would be clobbered by `create or replace` |
| new `record_handover(p_sale, p_lines)` | Mallool (host migration) | The order lock, verdicts and clamp, composed around the module's `record_sale` |
| `create_product`, `replace_product_bom`, `record_stock_adjustment`, `plan_bake`, `replace_bake_items`, `record_bake_production`, `create_demand_order`, `replace_order_items`, `mark/unmark_order_items_missing`, `update_order_lifecycle`, `delete_demand_order`, `pull_subscriptions_into_demand`, `open_demand_by_product`, `in_production_by_product`, `open_order_lines_by_product`, `create_receipt`, `replace_recipe_parts`, `replace_flour_composition_parts`, `merge_customers` | Mallool | |
| `customers`, `customer_subscriptions`, `orders`, `order_items`, `bakes`, `bake_items`, `production_runs`, `recipes`, `recipe_parts`, `flour_compositions`, `flour_composition_parts`, `ingredients`, `receipts`, `receipt_items`, `stores`, `additional_costs`, view `ingredient_prices`, their sequences | Mallool | |
| Per-function `revoke … from public, anon, authenticated; grant … to service_role` | Acorn, declarative per object (no catalog loops) | `20260831120000` proved default privileges do not hold |

**Migrations** — all 68 files: **Drop as a chain** (history stays in Mallool). Source material: the last link of each rewrite chain (`record_sale` #68, `checkout_tab` #64, `pay_tab_items` #65, `reopen_tab` #61, `sync_tab` #60, `amend_sale_date` #66, `close_day` #58, `top_products_by_revenue` #49) cross-checked against `schema.sql`. Specific: `20260728130001_seed_menu` → Drop (Mallool data); `20260607000001` customer seed → Mallool; `20260807120000`'s `profiles` backfill → host bootstrap; `20260814120000/120100` loops → replaced by declarative statements in the baseline; every data backfill/repair → Drop.

**Scripts**

| Item | Bucket | Reason |
|---|---|---|
| `backup_prod_db.sh`, `pgurl.sh`, `backup.env.example`, `com.mallool.dbbackup.plist` | Host — Acorn ships parameterised templates (`templates/scripts/`); D gets `backup_prod_db.sh` **before its first live migration** | Whole-DB dump, session pooler 5432, `SUCCESS` line |
| `release.sh`, `refresh-dev.sh` | Host (templates) | Prod-ref guard, backup-before-push, `--no-ff` merge, push only after deploy |
| `reset_pos_data.sql` | Acorn (`templates/reset-pos-data.sql`, POS tables only) | The go-live wipe DoubleJ will want |
| `migrate_sheet.py`, `reset_live_data.py`, `requirements.txt`, `scripts/README.md` | Mallool | Sheet migration |
| `delete_zz_tests.sql` | Drop | One-off |

**`public/` and config** — `sw.js` → Acorn (host copies via script; cache name from config); `manifest.json` → Host (module ships a generator; `id` is host-stable forever); `_headers`, icons → Host; five create-next-app SVGs → Drop. `next.config.ts` (project-ref guard + `transpilePackages`), `open-next.config.ts`, `wrangler.jsonc`, `tsconfig.json`, `postcss.config.mjs`, `vitest.config.ts` → each host + the package.

**Settings sections** — Acorn: menu sections, products (simple), stats. Host: settings index, users/roles (none exists; accounts via dashboard). Mallool: recipes, flour compositions, ingredients, additional costs, customers, stores, receipts, production, demand, stock.

**Dependencies** — `recharts` → Drop (no import anywhere). Keep: `next 16.2.12`, `react 19.2.4`, `zod ^4`, `idb ^8`, `lucide-react`, `clsx`, `tailwind-merge`, `@supabase/ssr ^0.6`, `@supabase/supabase-js ^2.49`, `@opennextjs/cloudflare ^1.20`, `wrangler ^4`, `vitest ^3`, `fake-indexeddb`, `tailwindcss ^4`. No Dexie, no Serwist (memory says otherwise; code disagrees).

### 3.3 The ambiguous middle, resolved

**Inventory spine → a port each host implements, not part of the module.**
Evidence: the POS never decrements stock in TypeScript. The only decrement is the `insert into product_movements` inside `record_sale`, gated on `products.cost_class = 'produced'` — a value only the bakery assigns. The oversell warning is a soft, non-blocking read of `on_hand − reserved`. DoubleJ has neither pool nor reservations.
Mechanism: (1) In SQL, the host owns **triggers on module tables**, not overrides of module functions: Mallool adds `after insert on sale_lines for each row` (join `sales` for `occurred_at`/`channel`; when `channel in ('quick','tab')` and `products.cost_class = 'produced'`, insert a `-qty` `product_movements` row, reason `'sale'`) and `after update of superseded_at on sales` (compensating `+qty` `'adjustment'` rows for the produced lines, what `reopen_tab` does inline today). Same transaction, same point in time as the inline inserts, and a module upgrade cannot clobber them. DoubleJ ships no triggers. (2) In TypeScript, `StockPort = (sb, productIds) => Promise<Map<id, { onHand; reserved }>>`, optional; the POS page renders the oversell warning only when the host provides it. DoubleJ: none. Mallool: wraps `onHandMap` and `demandByProduct`.

**Ledger → inside Acorn POS, as `@acorn/pos/ledger`.** Evidence: one writer family (all POS) and one reader that matters (`day_expected`). Day-close is inseparable from selling (open-tab guard, POS banner, stale trigger on every sale). "Receipts" in Mallool are supplier purchase bills and never touch the ledger — they detach cleanly and stay in Mallool. There are no customer receipts anywhere (Grove `CLAUDE.md` is wrong on this; §6 corrects it). Split trigger for a standalone Ledger module: a second writer family (Mallool Phase B expenses). Until then, a module with one consumer is ceremony.

**`record_sale` decomposition** (the design the module ships; the alternative and its cost are in the design memo, §4.4):
- Confirmed in code: the tab money paths never enter the handover branch (`lib/domain/tabs/service.ts` sends `order_id: null` into `checkout_tab`/`pay_tab_items`); the only handover caller is `app/(pos)/demand/[id]/DemandDetailClient.tsx` → `POST /api/sales` with `orderId`. So the split costs the module nothing.
- Module `record_sale(p_sale, p_lines)` = v9 steps 2, 3, 5 (line insert only), 9, 10: `insert … on conflict do nothing`, the replay verdict (`SALE_SUPERSEDED` or return), `sale_lines` inserts, the `sale_revenue` entry (skipped at 0), the `tip` entry. No `order_id`, no movements. `p_sale->>'channel'` ∈ `quick|tab|external`, default `quick`; `checkout_tab`/`pay_tab_items` set `channel = 'tab'` where they already set `tab_id`. Module helper `acorn_pos_sale_replay_verdict(p_sale_id)` exposes step 3's answer to hosts.
- Mallool `record_handover(p_sale, p_lines)` (host migration), in the current order: (1) lock the `orders` row and read `cancelled_at`/`delivered_at`, lock `order_items` by `product_id`; (2) `acorn_pos_sale_replay_verdict(id)`: `superseded` → raise `SALE_SUPERSEDED`, `replay` → return the id; (3) `ORDER_NOT_FOUND/CANCELLED/DELIVERED`; (4) clamp each line to `greatest(qty − fulfilled_qty − missing_qty, 0)`, drop zero lines, accumulate posted total and quantity; (5) posted quantity 0 → return (nothing was inserted, so nothing to delete — this removes today's insert-then-delete special case); (6) rewrite `p_sale` with `subtotal = total = posted`, `discount = 0`, LBP `amount_original`, `channel = 'external'`; (7) call `record_sale` (a `$0` comp posts lines and COGS, the ledger skips the zero entry, as today); (8) update `fulfilled_qty`, stamp `orders.delivered_at` when complete, `update sales set order_id = …`; (9) insert the `'handover'` `product_movements` rows itself (it knows the clamped quantities and the `order_id`; the `sale_lines` trigger skips `channel = 'external'`). The `orders` row lock serialises concurrent handovers, so the select-based verdict in step 2 is exact; `record_sale`'s own `on conflict` verdict remains the second net. Lock order `orders → order_items → sales` is unchanged.
- `list_pos_sales`: `channel in ('quick','tab') and superseded_at is null`; `list_quick_sales`: `channel = 'quick'` (replaces both the `order_id is null` filter and the `not exists tabs` anti-join). `sales_revenue_cogs`, `top_products_by_revenue`, `day_expected`, `close_day` stay channel-agnostic.
- TypeScript: `recordSaleSchema` loses `orderId`; `recordSale()` sends `channel: 'quick'`; Mallool adds `handoverSaleSchema` + `POST /api/handovers` calling `record_handover`, and `DemandDetailClient` calls that; the module's `mapRecordSaleError` keeps `SALE_SUPERSEDED`, Mallool's handler maps `ORDER_*`.
- Gate before Stage 3: a golden replay proving old-`record_sale` and new-`record_handover`+`record_sale` produce identical `sales`/`sale_lines`/`ledger_entries`/`product_movements`/`order_items` on a scripted input set (§7).

**Demand and reservations (`app/(pos)/demand`) → Mallool only.** The only POS touchpoint is `reserved` for the oversell warning, which becomes `StockPort.reserved`. The handover path becomes `record_handover` above.

**Customer kinds and subscriptions → Mallool only.** The POS references customers **nowhere**: `tabs` has `label`, no `customer_id`; `sales` has `order_id` and `tab_id`, no customer. Wholesale pricing is read only by the recipes settings page. DoubleJ launches with no customers table. Named customers/loyalty is a restaurant gap (§8).

### 3.4 Module contract — `@acorn/pos`

**Four layers, one direction** (challenge point 8). Each layer is a subpath family; a layer may import only the layers to its left. The direction is enforced by ESLint zones and pinned by `boundaries.test.ts`.

| Layer | Subpaths | Contents | May import |
|---|---|---|---|
| **core** | `./core/{tabs,ledger,products,menu,money,calendar}` (domain), `./core/offline` (`tabsStore`, `tabSync`, `outbox`, `sync`, `drainEngine`, `lock`, `db`, `net`, `conflicts`, translators), `./core/client` (typed `api` facade with `attemptGate` **inside** every tab mutator, `isTransientAuthError`, client config), `./core/flows` (`payment.ts` `runPayFlow`/`runResolveFlow`, `dbError`, `oversell`, `menuGroups`, `writeBatch`) | Domain services taking `(sb, input, ports)`, zod schemas, pure selectors and flows, the offline engine | `zod`, `idb`, `@supabase/*` types. **Never** `react`, `next/*`, `./server`, `./react`, `./pages` |
| **server** | `./server` (`server-only`: `configureAcornPos`, `getAcornPos`, supabase factories, `authedRoute`, `requireSession`, `requireRole`, `requireOwner`, `currentRole`, `fetchUserRole`), `./api/*` (19 route-handler modules exporting `GET/POST/PATCH/DELETE`) | Reads the config singleton and passes ports into core | core, `next/server`, `next/headers`, `next/navigation` |
| **react** | `./react` (`'use client'`: `AcornPosProviders`, `useAcornPos`, `useEngineState`, `usePayment`, `PaymentFields`, `MenuPicker`, `SyncPill`, `SaleDateEditor`, `PosHome`, `PosClient`, `TablesBoard`, `TabDetailClient`, `DayCloseForm`, `RecountForm`, `MenuSectionList`, `SignOutBar`) | React bindings and components over core; the only place React state lives | core, `react`, `next/link`, `next/navigation` |
| **pages** | `./pages/*` (Server Components, filenames without brackets: `pos`, `pos-history`, `tab-detail`, `day-close`, `stats`, `overview`, `settings-menu-sections`; optional `products`, `products-new`, `products-edit`) | Compose server + react into routable pages | everything |
| cross-cutting | `./middleware` (`createAuthMiddleware({ loginPath, homePath, publicPaths, legacyRedirects? })`, `MIDDLEWARE_MATCHER`), `./manifest`, `./testing`, `./styles.css` | | |

**Integration levels a host can choose:**

| Level | Host takes | Host writes | Supported from |
|---|---|---|---|
| L1 — full | pages, api, react, core, migrations (`npx acorn-pos mount`) | layout, shell, nav, auth pages, config | Stage 1 (DoubleJ) |
| L2 — components in host pages | api, react, core, migrations | its own pages and layouts composing `./react` components | Stage 1 (Mallool's `/overview` at Stage 3 is the first case) |
| L3 — headless | api, core, migrations | its own UI over `./core` (store, flows, client API) | Layering enforced from Stage 1; the core surface documented in `docs/core-api.md`; **not promised stable** until a second UI consumer exists |
| L4 — data only | migrations, `./core` domain services and schemas | its own API routes and UI | Same as L3 |

The gates that make L3/L4 safe live in core, not in the UI: `editOpen` in the store, `attemptGate` inside `api.tabs.*` mutators, `failedExit` as the one predicate, `tabValidity`/`buildSendable`/`buildPayInput` as the one validity source, `runPayFlow` as the one payment sequence. A custom UI renders what the core returns and cannot skip a gate.

**Other exports** (TS source, no build step; host sets `transpilePackages: ['@acorn/pos']`):

| Subpath / file | Contents |
|---|---|
| `./manifest` | `ROUTE_MANIFEST` — `{ hostPath, module, exports }` for every page and route file; `NAV_ENTRIES` |
| `./testing` | `assertHostMounts`, `assertMigrationsSynced`, `assertServiceWorkerSynced`, `assertMiddlewareMatcher` — a four-line host test |
| `./styles.css` | `.no-scrollbar` and any future POS-only CSS |
| `docs/core-api.md` | The L3/L4 surface: store mutators and selectors, flows, client API, domain services and their port parameters |
| `bin/acorn-pos` | `mount` (writes the thin host files), `sync` (migrations + `public/sw.js`), both with `--check` |
| `supabase/migrations/` | `<YYYYMMDD>0000NN_acorn_pos_<name>.sql` (infix marks module files in a host folder) + `CHECKSUMS`; idempotent so a live host can *apply* the baseline for convergence |
| `assets/sw.js` | Service-worker template with `__ACORN_SW_CACHE__` / `__ACORN_SW_SHELL__` placeholders; version suffix bumped by the module when SW logic changes |
| `templates/` | `host-bootstrap.sql` (`profiles`, `user_role`, `handle_new_user`, trigger, first-owner instructions), `reset-pos-data.sql`, `scripts/{backup_prod_db.sh, pgurl.sh, release.sh, refresh-dev.sh, backup.env.example, dbbackup.plist}`, `manifest.json`, `_headers`, `acorn-pos.config.example.ts` |
| `docs/` | `invariants.md` (from `pos-tabs-invariants-2026-09-01.md`), `contract.md`, `mount-manifest.md`, `migrations.md` |

Env var names are the Grove convention and unchanged: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`.

**`AcornPosConfig`** (host file `lib/acorn-pos.ts`, imported for side effect by every generated route file):

```ts
{
  brand:      { name: string; swCacheName: string; idbName?: string }   // DoubleJ: 'DoubleJ', 'doublej', 'doublej-pos'
  timeZone:   string                                                     // 'Asia/Beirut'
  currencies: { primary: 'usd'; secondary?: { code: 'lbp'; label: string } }
  paths:      { home: string; login: string }                            // DoubleJ '/pos' + '/login'; Mallool '/overview'
  auth:       { rolesSource: { table: 'profiles'; idColumn: 'id'; roleColumn: 'role' } | ((sb, userId) => Promise<RoleLookup>) }
  ports:      { cost: CostPort; stock?: StockPort }                      // module ships zeroCostPort and columnCostPort('unit_cost_usd')
}
```
The serialisable subset (`brand`, `timeZone`, `currencies`, `paths`) reaches client components through `<AcornPosProviders config={acornPos.clientConfig}>`. Manifest `id`/`start_url`, icons and nav are host files, not config.

**Host provides**

| What | Mallool | DoubleJ |
|---|---|---|
| Supabase project (dev + prod), CLI link, `.env.development` / `.env.production` / `.env.local` | existing | new (MANUAL) |
| Auth: users invited from dashboard, signup disabled, SMTP + Site URL + token-hash templates; `profiles` + `user_role` + `auth.users` trigger (from the bootstrap template) | existing | bootstrap template (MANUAL config) |
| `lib/acorn-pos.ts` with the `AcornPosConfig` above | `idbName 'mallool-pos'`, `swCacheName 'mallool'`, `Asia/Beirut`, both currencies, `home '/overview'`, cost = `loadCostContext`, stock = movements + demand | `'doublej-pos'`, `'doublej'`, `Asia/Beirut`, both currencies (assumed), `home '/pos'`, cost = `columnCostPort`, no stock port |
| Mount manifest: 9 page files under `app/(pos)/**` + 19 route files under `app/api/**`, written by `npx acorn-pos mount`; host-authored `app/(pos)/layout.tsx` (three lines: `requireSession()` + host shell) | Stage 3 | Stage 1/2 |
| Root layout with `<AcornPosProviders>`, `AppShell`/`BottomNav`, `middleware.ts` from `createAuthMiddleware` + the pasted `MIDDLEWARE_MATCHER` literal, `app/(auth)/**` pages (copied from Mallool, rebranded) | adapt; `/today → /overview` as a `legacyRedirects` entry | new |
| `public/manifest.json`, icons, `_headers`; `public/sw.js` synced | keep `id: /pos/tables` | new id, never changed after first install |
| `acorn_pos_settings.time_zone` row | `Asia/Beirut` | `Asia/Beirut` |
| Catalog write path: module's simple products CRUD, or the host's own | own (cost class, BOM) | module's |
| SQL, optional: triggers on `sale_lines`/`sales` for inventory, `record_handover`, host columns on module tables | all | none |
| Host migrations after the baseline: `products` extra columns, `sales.order_id`, `product_movements`, … | yes | none at launch |
| Deploy: `wrangler.jsonc` (own Worker name), `wrangler secret put SUPABASE_SECRET_KEY`, custom domain | existing | new (MANUAL) |
| Backup script + launchd, release script | existing | from templates (MANUAL install) |

**Schema and RLS ownership.** The module owns its 9 tables (8 + `acorn_pos_settings`), 16 functions, 2 triggers, its privileges, and RLS `enable` with zero policies. Hosts may add columns, FKs and triggers to module tables in their own later-timestamped migrations, and must never edit a module migration file (checksum test) or `create or replace` a module function. Nobody writes policies: authorization is TypeScript at `authedRoute`/`requireRole`, and the module's rule "anything that asks the database who the caller is stops working under the service role" holds for hosts too — actor ids are explicit parameters (`p_closed_by`).

### 3.5 Mallool-specific assumptions a restaurant would trip over

| Assumption | Where | Resolution |
|---|---|---|
| Brand strings "Mallool", 🍞, `Artisan sourdough order tracker`, amber `#78350f` | `app/layout.tsx`, `AuthShell.tsx`, `manifest.json`, `TablesBoard.tsx:95` ("Another Mallool window is open"), `menuPalette.ts` slot 0 | `config.brand`; the window-lock sentence takes `brand.name` |
| IndexedDB `mallool-pos`, SW caches `mallool-v4`/`-dev` (the Web Lock `pos-tab-sync` is already generic) | `offline/db.ts:8`, `public/sw.js:28` | `brand.idbName`, `brand.swCacheName`; module defaults `acorn-pos`/`acorn` |
| Manifest `id: /pos/tables` ≠ `start_url: /pos` | `manifest.json` | Host-stable identity; DoubleJ picks its own once |
| Supabase project refs hard-coded | `next.config.ts`, `release.sh`, `refresh-dev.sh` | Each host's own guard; templates parameterised |
| Worker name `mallool` + `WORKER_SELF_REFERENCE` | `wrangler.jsonc` | Host file |
| Seeded customers Mallool / Marwan / Khalil; kinds `internal`, `staff` | `20260607000001`, `EditCustomerForm.tsx` | Mallool only; POS never reads customers |
| Seeded menu (12 sections, 31 café products, 14 loaves, "Mallool Special Sandwich") | `20260728130001` | Dropped; DoubleJ enters its menu |
| USD/LBP fixed; `PRICE_MAX = 1_000_000` tuned for the LBP-in-USD-field typo | `money/index.ts`, 3 zod enums, DB CHECKs, `PaymentFields`, `PosClient`, day-close forms (`fmtLbp` ×3) | `config.currencies` hides LBP UI when `['usd']`; DB keeps both columns (LBP = 0); `PRICE_MAX` stays |
| Per-currency day-close rule; two count fields always rendered | `dayClose.ts`, `DayCloseForm` | Keep the rule; render only configured currencies |
| `Asia/Beirut` | Literal in `lib/utils.ts:34` and `pos/history/page.tsx:8`; Beirut-named helpers (`todayInBeirut`, `beirutDayStartIso`, …) called from ~10 POS files; 4 SQL functions | `createBusinessCalendar(config.timeZone)` replaces the helpers; SQL reads `acorn_pos_settings.time_zone` |
| Business date = calendar date, no cutover hour | `day_expected`, `close_day` | Open question for DoubleJ (trades past midnight?) |
| Dev port 8888, Site URL tied to it | `package.json`, Supabase dashboard | DoubleJ dev on **8889**; its Site URL must match |
| Roles `owner`/`cashier`, table `profiles`, default `cashier` | `lib/auth/roles.ts:43` hard-codes `'profiles'` | `config.roles`; first owner promoted by SQL (bootstrap doc) |
| Cashier may `reopen_tab`, amend tip/date on any tabs route | DEBT | Same posture for DoubleJ unless Marwan decides otherwise (open question) |
| Discord helper | — | **Does not exist** in code (`DISCORD_WEBHOOK_URL` unused); Mallool `CLAUDE.md:47` and Grove `CLAUDE.md` are stale |
| Backup paths `~/Documents/WorkDocs/Clients/Mallool/db-backups`, `~/.mallool/backup.env`, log `mallool-backup.log`, launchd label | scripts | DoubleJ: `~/.doublej/backup.env`, own dest dir, label `com.doublej.dbbackup` |
| `.env.local` = tooling secrets only (`MALLOOL_PROD_SECRET_KEY`, `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD`); per-env `SUPABASE_SECRET_KEY` in `.env.development`/`.env.production` | env layout | Same layout for DoubleJ (`DOUBLEJ_PROD_SECRET_KEY` if a script needs it) |
| Nav entries `/overview /pos /demand /production /stock /settings` | `BottomNav.tsx` | Host-owned; DoubleJ: `/pos /pos/history /day-close /stats(owner) /settings(owner)` |
| Overview shows to-bake and open orders | `overview/page.tsx` | DoubleJ uses `PosOverview` |
| `products.name` UNIQUE; `on conflict (name)` in seeds | schema | Keep unique per host; no cross-host merge |
| Handover sales excluded from POS lists by `order_id` | `list_pos_sales`, `list_quick_sales` | `sales.channel` |
| Doc status headers "dev only — not merged" | `tab-delivery-2026-08-25.md`, `rbac-2026-08-10.md` | Stale: merged in v0.2.0; noted in `docs/mallool/README.md` |

### 3.6 Memory harvest

**Carried into Grove** (into `CLAUDE.md` §6 or `docs/`):
- Working style: options with tradeoffs, pushback welcome, reaffirmation = decided (`user_marwan`); INVESTIGATE → PLAN → approval → IMPLEMENT; disposition table + challenge points + test-infra honesty (`feedback_planning_template`); review-round protocol and `REVIEW-LOG.md`/`DEBT.md` (`feedback_review_rounds`); commits small/imperative/no footer/never push (`feedback_commits`); `--no-ff` merges (`feedback_merge_noff`); order/item vocabulary (`feedback_terminology`); backup before any DB change (`feedback_db_backup`); subagent model split and why `/code-review` ignores `code-reviewer.md` (`project_subagent_models`, as tooling notes).
- Platform facts: three runtimes and the `.env.local` override trap; `middleware.ts` not `proxy.ts`; prod-ref guard; release order (tests → wrangler auth → linked ref is prod → dump → migrate → `--no-ff` merge → tag → deploy → push only on success); dev = second free Supabase project; launchd backups, session pooler 5432, `SUCCESS` line; testing migrations on dev via `psql` and recording the version (`project_multi_env_deploy`, `project_phase_b_decisions`).
- Auth/RBAC: signup disabled and the `weak_password` probe; SMTP before templates; token-hash `verifyOtp` flow; `/auth/confirm` exempt in middleware; 503-vs-401 for transient auth errors; revoke must name PUBLIC and re-grant `service_role`; `auth.uid()` is null under the service role; invite template never exercised live (`project_auth_roles`).
- POS/money: tips are not revenue but are in the drawer; per-currency reconciliation; `amend_day_close` re-reads expected; `close_day` guard scoped to the date; staleness trigger on every sale; `amount_original` null on USD rows; one device / one seller; offline outbox with client-UUID idempotency; `$0` sale is valid (`project_phase_b_decisions`, `project_operating_pivot`).
- Dev environment: port change must update Supabase Site URL; `?dev=1` SW flag and cache-name bump (`reference_dev_environment`, `project_sw_dev_chunkload` — mechanism updated: the flag is a query parameter, not the hostname guard the memory names).
- Two-spine architecture, three product classes, rough-first costing, build-not-buy (`project_operating_pivot`).

**Deliberately left behind** (with reason):
- `feedback_sync_trigger` "Sync the sheet" — Google Sheet migration, bakery only.
- `project_deliverer_role`, `project_phase3_roadmap` (superseded), `project_mallool` (2026-05 discovery state) — bakery history.
- `project_data_model_decisions` — bakes/breads model, retired.
- `project_legacy_retirement` — done; only its side effect matters (no Discord helper), recorded in §3.5.
- Owner/equity facts (Wissam three hats, equity shares), payroll phases — Mallool finance, out of scope.
- Mallool DEV test-account credentials — Mallool dev only; DoubleJ gets its own, recorded in DoubleJ's README when created.
- Mallool project refs and URLs — referenced, not copied, so Grove never points tooling at Mallool's databases by accident.
- Memory said Dexie + Serwist were adopted — false in code (`idb` + hand-rolled SW); not carried.

Nothing the POS depends on was dropped: every runtime rule the POS needs is in §3.4–3.5 or in the copied docs.

---

## 4. Decisions

### 4.1 Sequencing

| Axis | S1 — module first, then DoubleJ, then Mallool | S2 — DoubleJ as a fork-and-strip now, extract later | **S3 — extract through DoubleJ (recommended)** |
|---|---|---|---|
| Time until DoubleJ is in daily use | Longest: the module is built against no host, then a host is built against it | Shortest: days (copy, delete bakery, rebrand, new Supabase, deploy) | S2 plus ~2–4 days: the package move is mechanical (`git mv` + import rewrite + workspace config) and happens while the code is fresh |
| Rework the later stages need | Low if the contract is right; high if it was guessed (DoubleJ needs no ports, so nothing forces them to be designed well) | Highest: two diverging copies until extraction; the extraction reconciles them | Low: one copy, one contract shaped by both hosts' known needs |
| Risk carried into the Mallool re-integration | Medium: ports designed without a bakery test | High: Mallool keeps evolving the POS while DoubleJ's fork ages | Medium: same as S1, mitigated because the three ports are already identified from the code map and stubbed for DoubleJ |
| How a POS bugfix reaches both hosts afterwards | Fix in `@acorn/pos`, both hosts pick it up | Cherry-pick by hand between two forks — the "one-off copy" Marwan does not want | Fix in `@acorn/pos`, both hosts pick it up |

**Recommendation: S3.** The difference between S2 and S3 is *when* the POS code moves into a package, and it is far cheaper before DoubleJ has its own history. Tradeoff: S3 delays DoubleJ by the package move and by one spike; if the spike fails (§5.1 step 1.0), fall back to S2 for DoubleJ and solve packaging afterwards.

### 4.2 Packaging

| Axis | **Workspace package, TypeScript source (recommended)** | Prebuilt package (`tsc` → `dist/`) | No package: `DoubleJ/acorn-pos/src` + tsconfig `paths` (spike fallback) |
|---|---|---|---|
| Build step | None; host sets `transpilePackages: ['@acorn/pos']` | `npm run build -w @acorn/pos` before every host build | None |
| Turbopack + OpenNext risk | The symlinked source must compile — the spike's question | Lowest | None |
| Boundary enforcement | Real: `exports` map, peers only, no `@/` inside the package | Real | ESLint only |
| Mallool later (tarball) | Needs `transpilePackages` and a Tailwind `@source` into `node_modules`; may need the prebuild anyway | Works as-is | Not consumable |

**Decision: TypeScript-source workspace package**, falling back to the prebuild if the spike says so (same boundary, one extra step), and to extraction-by-directory only if both fail (same `src/` layout, package deferred to Stage 3).

Mechanics (from the design memo; checked against the installed Next 16.2.12, `@opennextjs/cloudflare` 1.20.2, Tailwind 4.3.0, Supabase CLI 2.111):
- **Mounting.** `npx acorn-pos mount` writes the thin host files, each two lines: `import '@/lib/acorn-pos'` (initialises the server config) and `export { POST } from '@acorn/pos/api/tabs/sync'` (or `export { default } from '@acorn/pos/pages/pos'`). `--check` is the host's test. Route segment config (`dynamic`, `runtime`, `revalidate`) must be a literal in the host file — the module uses none. `'use client'` crosses the package boundary as long as the package resolves the host's `next`/`react` (peer dependencies only; never in `dependencies`, or two Reacts). `next/font` stays in the host layout. A catch-all segment delegating to a package router was rejected: it loses per-route handlers, per-route code splitting, and the route-gate test.
- **Config plumbing.** A `server-only` singleton: host `lib/acorn-pos.ts` calls `configureAcornPos(config)` at module top level; package code calls `getAcornPos()` lazily inside request handling and throws a named error if unconfigured; package tests configure a fixture in vitest `setupFiles`. Client: `<AcornPosProviders config={acornPos.clientConfig}>` exposes `useAcornPos()` and sets the module-level client config synchronously during render (children's effects run before the parent's, so not in an effect).
- **Monorepo build.** Exactly **one `package-lock.json`, at `Grove/`** (Next and OpenNext both infer the workspace root from lockfiles and warn or mis-shim when they find two). Host `next.config.ts` sets `outputFileTracingRoot: path.join(import.meta.dirname, '..')`; OpenNext then emits a one-line shim `handler.mjs` re-exporting `./DoubleJ/handler.mjs`; `wrangler.jsonc` `main` is unchanged.
- **Tailwind v4.** Host `globals.css`: `@import "tailwindcss"; @import "@acorn/pos/styles.css"; @source "../../Acorn/packages/pos/src";` (automatic detection skips `node_modules` and symlinks out of the app).
- **No `@/` alias inside the package.** Next resolves path aliases from the app's tsconfig only; a nested alias passes `tsc` and vitest and fails `next build`. Relative imports within `src/`.
- **Migrations.** Package `supabase/migrations/<YYYYMMDD>0000NN_acorn_pos_<name>.sql` + `CHECKSUMS` (append-only after a release). `npx acorn-pos sync` copies byte-for-byte into the host folder; `--check` fails on drift and on stale infix files. Hosts author their own with `supabase migration new` (real timestamps, always later). `supabase db push` refuses out-of-order files by default (`--include-all` is the explicit override) — the real safety net. The CLI applies one migrations directory (`config.toml [db.migrations].schema_paths` is for declarative diffs only) — confirm from the `config.toml` that `supabase init` generates in `DoubleJ/` (step 2.4). Upgrade of a live host: bump, `npm install`, `sync`, backup, `db push --dry-run`, push, deploy — DB before app, and module SQL must stay compatible with the previous app version for the minutes between.
- **Service worker.** `assets/sw.js` template; `sync` renders `public/sw.js`; `--check` compares bytes.
- **`@acorn/pos/package.json`**: `private: true` (blocks publish, not `npm pack`), `type: module`, `files: [src, supabase, assets, bin, README.md]`, `bin`, `exports` as in §3.4 (`*` substitutes across slashes, so `@acorn/pos/api/tabs/sync` → `./src/api/tabs/sync.ts`), `peerDependencies` `next >=16.2.11 <17`, `react ^19.2`, `react-dom ^19.2`, `@supabase/ssr ^0.6.1`, `@supabase/supabase-js ^2.49.8`, `zod ^4.4`; `dependencies` `idb`, `clsx`, `tailwind-merge`, `lucide-react`, `server-only`; `devDependencies` vitest, fake-indexeddb, typescript, eslint, eslint-config-next 16.2.12, `@types/*`. Scripts `test`, `typecheck`, `lint`.
- **DoubleJ** depends on `"@acorn/pos": "*"` through the workspace; one Cloudflare Worker per host (`wrangler.jsonc` name `doublej`, self-reference binding `doublej`).
- **Mallool later.** `npm pack -w @acorn/pos` → `Mallool/MalloolApp/vendor/acorn-pos-<v>.tgz`, `"@acorn/pos": "file:vendor/acorn-pos-<v>.tgz"`: zero infrastructure, lockfile integrity hash, deliberate upgrades, ~200 KB per version. GitHub Packages (private registry, a PAT in both repos) if a third consumer appears. A `file:` path to the sibling checkout is for local experiments only (two lockfiles fight; the tracing root would have to climb to `Client/`). npm has no git-subdirectory dependencies. The alternative "Mallool joins the Grove workspace" stays available (§5.3) but relocates Mallool's repo, memory dir and script paths.

### 4.3 Git topology

| Axis | **G1 — one repo at `Grove/`, npm workspaces (recommended)** | G2 — a repo per subproject, no repo at the root | G3 — repo at the root plus nested repos |
|---|---|---|---|
| Daily workflow | `npm install` once; DoubleJ imports `@acorn/pos` via the workspace symlink; one commit can touch both | Two checkouts; DoubleJ needs `npm link` or a `file:` dep; a POS fix is two commits in two repos | Nested repos confuse every tool; rejected outright |
| Release and tags | Prefix tags: `acorn-pos-v0.1.0`, `doublej-v0.1.0` | Natural per repo | — |
| Mallool consumption later | npm cannot install a git dependency from a subdirectory → vendored `npm pack` tarball (recommended), Mallool joins the workspace, or GitHub Packages | Raw git dependency on the Acorn repo works | — |
| Review/merge conventions | `main` + `development`, feature branches, `--no-ff` merges, one `REVIEW-LOG.md`/`DEBT.md` per subproject | Same per repo | — |
| Cost | Mallool's path is decided later; a second release line in one repo needs prefixed tags and per-host release scripts | Cross-repo pinning and PRs for one developer with no CI — the exact cost Mallool's ADR rejected | — |

**Decision: G1.** Branches `main` (released) and `development` (integration), feature branches off `development`, `--no-ff` merges, no push without being asked. Remote creation is MANUAL and optional at Stage 0.

### 4.4 Judgment calls in this plan (self-audit)

| Call | Alternative | Recommendation | Cost of the recommendation |
|---|---|---|---|
| `record_sale`: module function + Mallool `record_handover` wrapper + host triggers for inventory | Hook functions inside one `record_sale` the host `create or replace`s | Wrapper + triggers | Mallool re-composes the order lock and verdict order in its wrapper (mitigated by the exported replay verdict and the golden replay test). Hooks would need six override points whose correctness lives in their ordering, and a module upgrade's `create or replace` would clobber host overrides |
| Time zone in `acorn_pos_settings` (data) | An overridable SQL function, or a literal per host build | Settings row | One extra table; the same upgrade-safety argument as above |
| Mallool consumes a vendored tarball | Mallool joins the Grove workspace; GitHub Packages | Tarball, decided at Stage 3 | A `pack` step per upgrade and a binary in Mallool's repo; in exchange Mallool's repo, memory and scripts stay where they are, and upgrades are deliberate |
| UI/logic decoupling depth: enforce the four-layer direction and move the gates into core, but design no headless API beyond what the module's own UI uses | Design a full headless API (state machines, selectors, events) for hypothetical L3 hosts now | Enforce + move gates; document the surface; promise stability later | A future L3 host may find the surface awkward and force a breaking change; cheaper than designing for a consumer that does not exist (the same discipline Mallool's ADR applied) |
| Ports as parameters of core services, read from the singleton only in the server layer | Core services read `getAcornPos()` directly | Parameters | Slightly more plumbing in the 19 route handlers; in exchange L4 hosts and tests call core with no singleton |
| Ledger inside `@acorn/pos` | Separate `@acorn/ledger` package from day one | Inside, with subpath exports | A later split touches `package.json` and import paths; low. The alternative is a package with one consumer |
| Catalog (`menu_sections`, `products` core) inside the module | Catalog as a host-provided port only | Inside | Mallool extends the table via host migrations and keeps its own write path; the module ships a simple CRUD DoubleJ uses as-is |
| Config reaches module code via a server-side singleton the host initialises | Every host re-export file passes config to a factory | Singleton + React context for client components (mechanics in §4.2) | An uninitialised singleton fails at runtime, not compile time; guarded by a loud error and a test |
| `.claude/agents/` committed in Grove | Gitignore `.claude/` wholesale as Mallool does | Commit `agents/`, ignore `settings.local.json` and `worktrees/` | Deviates from Mallool; agents are project conventions and should survive a clone |
| Mallool docs copied verbatim into `docs/mallool/` | Rewrite them as Acorn specs now | Verbatim + provenance README; the module's own `invariants.md` is derived in Stage 1 | Stale status headers travel with them (noted in the README) |
| DoubleJ currencies default to `['usd','lbp']` | USD only | Both, until the owner says otherwise | None: the LBP fields disappear by config |
| DoubleJ dev port 8889 | Reuse 8888 | 8889 | Site URL in the DoubleJ dev project must match (recorded) |
| `sales.channel` column | Keep `order_id` filters in the module | `channel` | A new column in the baseline; Mallool's adoption migration backfills it from `order_id`/`tab_id` |
| DoubleJ overview = module's `PosOverview` | Land directly on `/pos` with sign-out on the board | `PosOverview` | One extra page; keeps sign-out reachable for a cashier without touching the board |
| Baseline migrations built from migration files + `schema.sql`, verified by a MANUAL `pg_get_functiondef` diff on Mallool dev | Build from a live `pg_dump` of Mallool | Files + manual diff | Grove never connects to Mallool's databases; Marwan runs the diff |

---

## 5. Execution plan

Conventions for every step: **Done** is a concrete check; **Back out** is how to undo; **Time** is rough. MANUAL steps are Marwan's and are written out. Commands run from the directory named.

### 5.0 Stage 0 — fill in the scaffold (runs on approval, then STOP)

| # | Step | Done | Back out | Time |
|---|---|---|---|---|
| 0.1 | Initialise the repo at the root: `cd /Users/marwantutunji/Workspace/Client/Marwan/Grove && git init -b main`, then `git checkout -b development`. | `git status` lists the scaffold as untracked; branch is `development` | `rm -rf Grove/.git` | 5 min |
| 0.2 | Root tooling: `package.json` (`name: grove`, `private`, `engines.node ">=22 <23"`, `workspaces: ["Acorn/packages/*", "DoubleJ"]`, scripts `test`/`lint`/`typecheck` fanning out with `--workspaces --if-present`); `.nvmrc` = `22`; `.gitignore` (node, `.next`, `.open-next`, `.wrangler`, `.dev.vars`, `cloudflare-env.d.ts`, `.env` + `.env.*` with `!.env.example`, `supabase/.temp/`, `backups/`, `*.log`, `.DS_Store`, `.claude/settings.local.json`, `.claude/worktrees/`, `*.pem`, `*.key`); stub `Acorn/packages/pos/package.json` (`@acorn/pos`, `0.0.0`, private) and `DoubleJ/package.json` (`doublej`, `0.0.0`, private); `npm install` to validate the workspace graph and write `package-lock.json`. | `npm query .workspace` lists both packages; `node -e "require('./package.json')"` ok | `git clean -fdx` on the new files | 15 min |
| 0.3 | `.claude/agents/code-reviewer.md` and `Explore.md` copied from Mallool's `.claude/agents/` (unchanged). | Files present; `git check-ignore` says not ignored | delete | 5 min |
| 0.4 | Subproject scaffolds: `Acorn/README.md` (rewritten: platform, `packages/pos`, how to run tests), `Acorn/REVIEW-LOG.md` + `Acorn/DEBT.md` (header line only), `Acorn/packages/pos/README.md` (contract pointer to the plan §3.4); `DoubleJ/README.md` (purpose, the three-runtime env table, dev port **8889**, backup rule, MANUAL resources list), `DoubleJ/REVIEW-LOG.md`, `DoubleJ/DEBT.md`, `DoubleJ/.env.example` (names only: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY` per env; `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD` in `.env.local`), `DoubleJ/.dev.vars.example`. | Each file exists and `git diff --stat` shows only additions | delete | 25 min |
| 0.5 | Docs snapshot: `mkdir docs/mallool` and copy verbatim from `/Users/marwantutunji/Workspace/Client/Mallool/docs/`: `architecture-modularity-2026-07-15.md`, `pos-tabs-invariants-2026-09-01.md`, `tab-delivery-2026-08-25.md`, `day-close-2026-08-07.md`, `rbac-2026-08-10.md`, `auth-and-roles-2026-08-06.md`, `order-reservations-2026-07-21.md`, `assessment-2026-07-14.md`; plus `MalloolApp/README.md` as `docs/mallool/mallool-app-README.md`. Write `docs/mallool/README.md`: source commit `02f8a6d` (v0.2.0, 2026-09-06), read-only snapshot, the two stale "not merged" status headers, and which doc feeds which Acorn spec. | `diff` of each copy against its source is empty | `rm -rf docs/mallool` | 15 min |
| 0.6 | Save the approved plan as `docs/acorn-pos-extraction-plan-2026-09-08.md` (this file, verbatim, with a one-line "Approved YYYY-MM-DD" header). | File present | delete | 5 min |
| 0.7 | Update `CLAUDE.md` exactly per §6. | Every §6 edit applied; no other line changed (`git diff CLAUDE.md`) | `git checkout -- CLAUDE.md` | 20 min |
| 0.8 | Commits on `development`, small and logical, no footer: `Initialise Grove workspace scaffold` (0.1–0.4), `Snapshot Mallool POS docs at v0.2.0` (0.5), `Add the Acorn POS extraction plan` (0.6), `Record extraction decisions in CLAUDE.md` (0.7). No push. | `git log --oneline` shows four commits; `git status` clean | `git reset --soft` | 10 min |
| 0.9 | **STOP for review.** Report the tree, the commits, and the open questions. | — | — | — |

MANUAL (optional, any time): create a private GitHub repo `grove` and `git remote add origin …`. Nothing is pushed until asked.

### 5.1 Stage 1 — Acorn POS (on explicit go; one pass with Stage 2)

| # | Step | Done | Back out | Time |
|---|---|---|---|---|
| 1.0 | **Packaging spike.** Root workspaces; stub `@acorn/pos` with four exports (an async server page using `cookies()` and `redirect`, a `'use client'` counter with `bg-fuchsia-500`, a dynamic page with the `params` promise, a route handler with `GET`+`POST` and params, a `createAuthMiddleware` stub adding a header, a `server-only` singleton, a `'use client'` provider, and a vitest importing `fake-indexeddb/auto` + `idb`), each with an `ACORN_SPIKE_*` marker; a bare `DoubleJ` app from Mallool's five config files (`next.config.ts` with `transpilePackages` + `outputFileTracingRoot: '..'`, `open-next.config.ts`, `wrangler.jsonc` named `doublej`, `postcss.config.mjs`, `tsconfig.json`), thin host files, root layout with the provider, `globals.css` with the `@source`, `middleware.ts` with the literal matcher. Delete any `DoubleJ/package-lock.json`; `npm install` at the root. Run from `DoubleJ/`: `npm run typecheck`, `npx vitest run -w @acorn/pos`, `npx next build`, `npx opennextjs-cloudflare build`, `npx wrangler dev` + `curl` the four URLs + click the counter in a browser, `npx wrangler deploy --dry-run --outdir <scratchpad>`. | **Pass**: no `Module not found` for `@acorn/pos/*`; the counter hydrates; fuchsia renders; `/api/spike/abc` → `{"id":"abc"}`; the middleware header is present; `grep -c ACORN_SPIKE_ .open-next/server-functions/default/DoubleJ/handler.mjs` > 0 with the one-line shim at `.open-next/server-functions/default/handler.mjs`; no "inferred your workspace root" warning; the package vitest passes. **Fail** → fallbacks in order: set `turbopack.root`; `tsc` prebuild to `dist/`; tarball install; extraction by directory. A failure with no working fallback flips sequencing to S2. | delete the spike files | 2–3 h |
| 1.1 | **Snapshot.** `rsync -a --exclude node_modules --exclude .next --exclude .open-next --exclude .wrangler --exclude backups --exclude supabase/.temp --exclude '.env*' --exclude tsconfig.tsbuildinfo /Users/marwantutunji/Workspace/Client/Mallool/MalloolApp/ DoubleJ/`; remove `DoubleJ/package-lock.json`; commit `Import Mallool v0.2.0 snapshot (02f8a6d)`. | `git show --stat HEAD` lists the import; `diff -rq` against the source shows only excluded paths | `git reset --hard HEAD~1` | 15 min |
| 1.2 | **Whitelist the host remainder** (a whitelist, not a blacklist, so DoubleJ inherits nothing by omission). Keep in `DoubleJ/`: `app/(auth)/**`, `app/layout.tsx`, `app/page.tsx`, `app/globals.css`, `components/{AppShell,BottomNav,SignOutBar}.tsx`, `middleware.ts`, `lib/supabase.ts` (browser client, login form only), the five config files, `vitest.config.ts`, `eslint.config.mjs`, `public/{manifest.json,_headers,icons/}`, `scripts/{backup_prod_db.sh,pgurl.sh,backup.env.example,release.sh,refresh-dev.sh,com.mallool.dbbackup.plist}` (renamed in 2.x), `README.md`. **Move** the POS set to the package (1.3). **Delete** everything else, in batches with `tsc` + `eslint` green at each commit: bakery route groups, demand, receipts, catalog form, all settings pages but menu-sections, bakery API routes, `lib/domain/{orders,production,inventory}`, `products/{bom,cost}.ts`, `lib/pricing.ts`, `lib/queries/*`, `lib/services`, `lib/validators` except `menuSections`, `lib/hooks`, the pickers, all 68 migrations, `schema.sql`, `seed.sql`, the Python scripts and `requirements.txt`, `recharts`. | `grep -riE "bread|recipe|flour|\bbake" DoubleJ/app DoubleJ/lib` empty; `tsc` clean | revert the batch commits | 2–3 h |
| 1.3 | **Move the POS into the package** per the move map below: `git mv` sources and tests into `Acorn/packages/pos/src/…`; codemod `@/lib/...` → relative, `@/components/{Outbox,TabSync}Provider` → `../../react/providers/…`, `@/lib/types` → `../../core/types` (type-only, so core-safe); add `import 'server-only'` to every `src/server/**` entry; package `package.json`, `tsconfig.json` (extends a root `tsconfig.base.json`, `noEmit`, `moduleResolution: bundler`, `jsx: react-jsx`, `include: ["src"]`, no `paths`), `vitest.config.ts` (`src/**/*.test.{ts,tsx}`, no alias), `eslint.config.mjs` encoding the four-layer direction (§3.4): `src/core/**` may not import `react`, `next/*`, `server-only`, `src/server/**`, `src/react/**`, `src/pages/**`; `src/server/**` may not import `src/react/**` or `src/pages/**`; `src/react/**` may not import `src/server/**` (client boundary) or `src/pages/**`; plus `boundaries.test.ts` reading the computed config (bite: import `react` from `src/core/tabs/totals.ts`). Package layout: `src/{core,server,api,react,pages,middleware,manifest,testing}`. | `npm run typecheck -w @acorn/pos` clean; `npm test -w @acorn/pos` green with the same file count as Mallool's POS subset (≈30); every `src/core/**` test runs with no React in the graph | `git mv` back | 1 day |
| 1.4 | **Config seam.** `src/core/config` (`AcornPosConfig` types, client-config accessors) + `src/server/config.ts` (`configureAcornPos`, `getAcornPos`, `clientConfig`); `src/core/calendar` (`createBusinessCalendar(timeZone)`) replacing `todayInBeirut`/`beirutDayStartIso`/`beirutDayOf`/`beirutWeekStart*`/`middayUtcIso`/`formatDate`/`formatLongDate`/`formatSaleDate`/`formatSaleTime`/`formatWeekRange` at their ~10 call sites and the literal in `pos-history`; `src/core/money/format.ts` (`formatUSD`, `formatUSDFine`, `formatLbp` replacing the three inline `fmtLbp`); `cn` → `src/react/cn.ts`; the window-lock sentence takes `brand.name`; `DB_NAME` from `clientConfig.brand.idbName` (default `acorn-pos`); `assets/sw.js` template; `currencies.secondary` gates every LBP field and the day-close LBP column in the UI (DB columns stay); `paths.home`/`paths.login` in `requireRole`, `sign-out`, `createAuthMiddleware` (+ `legacyRedirects`, `MIDDLEWARE_MATCHER`). `routeGates.test.ts`'s in-handler marker becomes `calendar.today()`. | `grep -rn "Beirut\|mallool" Acorn/packages/pos/src` shows only the documented default in `config`; `config.test.ts` green (unconfigured throws; `secondary` absent hides LBP — pure helper, not a render test) | — | 1 day |
| 1.4b | **Gates into core.** `attemptGate` moves from `app/(pos)/pos/tables/` into `src/core/client/api.ts` so every `api.tabs.*` mutator runs it (the eight-surface census becomes one call site); `failedExit`, `countFailedByExit`, `tabValidity`, `buildSendable`, `buildPayInput`, `buildCheckoutInput`, `runPayFlow`, `runResolveFlow`, `nextDbError`, `oversellHits`, `groupBySection` live in `src/core/flows` or `src/core/offline`; `usePayment`, `useEngineState`, the providers and every component stay in `src/react`. `docs/core-api.md` lists the resulting surface. | `grep -rn "from 'react'\|from \"react\"\|next/" Acorn/packages/pos/src/core` empty; the census test asserts `attemptGate` is called for every mutator in `api.tabs` (bite: remove it from one) | — | half a day |
| 1.5 | **Ports and `record_sale`.** `CostPort` (`zeroCostPort`, `columnCostPort('unit_cost_usd')`) passed as a parameter into `recordSale`, `checkoutTab`, `payTabItems` (the server layer reads `getAcornPos().ports.cost` and passes it; core never reads the singleton); optional `StockPort` in the POS page; `recordSaleSchema` drops `orderId`, gains `channel`; SQL per §3.3: module `record_sale`, `channel` in `checkout_tab`/`pay_tab_items`, `acorn_pos_sale_replay_verdict`, `list_pos_sales`/`list_quick_sales` on `channel`. | Ledger and tabs service tests updated and green; `supabase/dev/proofs.sql` written (executed in 2.4) | — | 1 day |
| 1.6 | **Baseline migrations.** `20260915000001_acorn_pos_baseline_tables.sql` (`create extension if not exists pgcrypto`; 9 tables with `if not exists`; two-step `sales_tab_id_fkey`; indexes; `acorn_pos_settings` seeded `Asia/Beirut`; `enable row level security` everywhere), `…000002_acorn_pos_baseline_functions.sql` (16 functions, `create or replace`, bodies from the last link of each rewrite chain cross-checked against `schema.sql`, with the §3.3 deltas and `time_zone` from settings), `…000003_acorn_pos_baseline_triggers_grants.sql` (`drop trigger if exists` + `create trigger` ×2; per-function `revoke all … from public, anon, authenticated; grant execute … to service_role`); `CHECKSUMS`. Apply to a local scratch database (`supabase start`; Docker 29 is installed) from empty, twice. **MANUAL, before 2.4:** on Mallool **dev**, `select proname, pg_get_functiondef(oid) from pg_proc where proname in (…16 names…)` and diff against the baseline bodies, expecting only the documented deltas. | Both applies succeed; `migrationsChecksum.test.ts` green; the manual diff shows only the listed deltas | — | 1 day |
| 1.7 | **CLI and testing exports.** `bin/acorn-pos.mjs` (`mount`, `sync`, `--check`, `--force`), `src/manifest.ts` (`ROUTE_MANIFEST`), `src/testing/` (the four `assert*` helpers), module `routeGates.test.ts` (owner-only: `menu-sections`, `products`, `sales/date`; must-stay-open: `sales`, `sales/tip`, `tabs/**`, `day-closes`; in-handler: `day-closes/by-id`). | `npx acorn-pos mount --check` fails on a deleted host file and passes after `mount`; same for `sync --check` after a one-byte edit | — | half a day |
| 1.8 | **Templates.** `templates/host-bootstrap.sql` (from `20260807120000` minus `day_closes`; plus "promote the first owner" SQL), `templates/reset-pos-data.sql`, `templates/scripts/*` parameterised on app name, dest dir, plist label and project refs, `templates/manifest.json`, `templates/_headers`, `templates/acorn-pos.config.example.ts`. | Rendered for `doublej` in 2.3/2.6 without hand edits | — | 2 h |
| 1.9 | **Docs and debt.** `Acorn/packages/pos/docs/{contract.md, invariants.md, mount-manifest.md, migrations.md}`; `docs/acorn-pos-contract-2026-09-XX.md` in Grove; `Acorn/DEBT.md` seeded with the inherited Mallool items that moved with the code (untyped `tabs`/`tab_items`, missing `ledger_entries(sale_id)` index, no `tabs.updated_at`, the delivered-clamp triplication, cashier role gates on tabs routes, `$0` tab checkout directed work, Resolve band discoverability). Tag `acorn-pos-v0.1.0` once 2.11 passes. | Files exist; every DEBT line carries its reason | — | half a day |

**Stage 1 done** as a whole: `npm test` at the Grove root green; `npm run typecheck` green in both workspaces; `cd DoubleJ && npx next build` succeeds with every manifest route mounted; `npx acorn-pos mount --check && npx acorn-pos sync --check` pass. Roughly 5–6 working days plus the spike; steps 2.1–2.3 can run in parallel from 1.3 on.

**Move map** (representative rows; the full list is produced by 1.3):

| Mallool source | Package path | What changes |
|---|---|---|
| `lib/domain/money/index.ts` | `src/core/money/index.ts` | none |
| `lib/utils.ts` | split: money formatting → `src/core/money/format.ts`; Beirut calendar → `src/core/calendar/index.ts`; `cn` → `src/react/cn.ts`; `formatGrams` stays in Mallool | callers switch to `getAcornPos().calendar` (server) / `useAcornPos().calendar` (client) |
| `lib/domain/tabs/*` + tests | `src/core/tabs/*` | `CostPort` parameter instead of importing `products/cost`; `channel: 'tab'` instead of `order_id: null` |
| `lib/domain/ledger/*` + tests | `src/core/ledger/*` | `recordSaleSchema` drops `orderId`; `CostPort` parameter; `channel: 'quick'` |
| `app/(pos)/pos/tables/{payment,attemptGate,dbError}.ts`, `pos/{oversell,menuGroups}.ts`, `lib/features/pos/ui/writeBatch.ts` + tests | `src/core/flows/*` (`attemptGate` inside `src/core/client/api.ts`) | pure modules leave the UI folders; no logic change |
| `lib/domain/products/cost.ts`, `lib/pricing.ts` | stay in Mallool | Mallool's `CostPort` implementation |
| `lib/domain/products/{schema,service}.ts` | `src/core/products/*` (core fields) | Mallool keeps its class-discriminated form and routes |
| `lib/queries/reference.ts` (`listMenuSections`), `lib/validators/menuSections.ts` | `src/core/menu/{queries,schema}.ts` | |
| `lib/features/pos/offline/**` + tests | `src/core/offline/**` | `DB_NAME` from client config |
| `lib/api/handlers.ts` | `src/server/authedRoute.ts` | clients and `fetchUserRole` from the singleton |
| `lib/api/client.ts` | `src/core/client/api.ts` (POS endpoints only; tab mutators wrapped in `attemptGate`) | Mallool composes `{ ...acornApi, receipts, … }` later |
| `lib/auth/{roles,guard,transientAuth}.ts` + tests | `src/server/auth/*` (+ `transientAuth` re-exported from `./middleware`) | `requireRole` redirects to `paths.home`; `fetchUserRole` reads `auth.rolesSource` |
| `lib/supabase-server.ts`, `lib/supabase-admin.ts` | `src/server/supabase.ts` | none; `lib/supabase.ts` stays host |
| `lib/types.ts` | `src/core/types.ts` (module tables only; types are layer-neutral) | host `Database = AcornDatabase & HostDatabase` |
| `app/(pos)/pos/page.tsx` | `src/pages/pos.tsx` | `StockPort` optional; `cost_class` dropped from `PosProduct` |
| `app/(pos)/pos/{PosHome,PosClient,MenuPicker,SyncPill,SaleDateEditor,usePosBack,menuPalette}.*` | `src/react/pos/*` | calendar/money/api imports |
| `app/(pos)/pos/tables/{TablesBoard,PaymentFields,usePayment}.*` | `src/react/tables/*` | brand sentence; the pure modules beside them went to core |
| `app/(pos)/pos/tables/[id]/*`, `history/page.tsx` | `src/pages/tab-detail.tsx`, `src/react/tables/TabDetailClient.tsx`, `src/pages/pos-history.tsx` | |
| `app/(finance)/day-close/*` | `src/pages/day-close.tsx`, `src/react/day-close/*` | LBP gated by `currencies.secondary` |
| `app/(protected)/stats/page.tsx`, `settings/menu-sections/*` | `src/pages/stats.tsx`, `src/pages/settings-menu-sections.tsx`, `src/react/settings/MenuSectionList.tsx` | |
| `app/api/{tabs/**,sales/**,day-closes/**,menu-sections/**,products/**,sign-out}` (19) | `src/api/**` (no brackets: `tabs/[id]/route.ts` → `tabs/by-id.ts`) | imports; `sign-out` → `paths.login` |
| `components/{OutboxProvider,TabSyncProvider,SyncBanners,useEngineState,RegisterSW}.tsx` | `src/react/providers/*` + `AcornPosProviders` | |
| `middleware.ts` | `src/middleware.ts` | `createAuthMiddleware`, `MIDDLEWARE_MATCHER`; `/today → /overview` becomes Mallool's `legacyRedirects` |
| `public/sw.js` | `assets/sw.js` | templated cache name and shell path |
| `scripts/reset_pos_data.sql` | `templates/reset-pos-data.sql` | POS tables only |
| `components/{AppShell,BottomNav,SignOutBar}.tsx`, `app/(auth)/**`, `app/layout.tsx`, `app/globals.css`, `public/manifest.json`, icons, scripts, deploy config | host (DoubleJ rebrands) | `AppShell`'s guard half is the module's `requireSession()` |

### 5.2 Stage 2 — DoubleJ (on explicit go; runs as the same pass as Stage 1)

| # | Step | Done | Back out | Time |
|---|---|---|---|---|
| 2.1 | **MANUAL — Supabase.** Create two projects in Marwan's org: `DoubleJ` (prod) and `DoubleJ Dev`; pick a region (Mallool sits in Seoul/Tokyo, so region was never chosen for latency; Frankfurt `eu-central-1` is a reasonable default for Lebanon — Marwan's call); record both project refs; set a strong DB password each. Then, per project, in the dashboard or via the Management API: Authentication → disable public signup; Site URL (dev `http://localhost:8889`, prod the eventual domain or the `workers.dev` URL); redirect allow-list `<site>/auth/confirm`, `<site>/reset-password`; SMTP first (Resend, a sending domain the owner or Marwan controls — open question), then switch the recovery **and** invite templates to `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=recovery|invite&next=/reset-password`. Probe: `POST /auth/v1/signup` with a short password returns `signup_disabled`. | Both refs in `DoubleJ/README.md`; probe passes on both | delete projects | 1 h |
| 2.2 | Env wiring: `DoubleJ/.env.development` and `.env.production` (URL, publishable key, secret key per project), `.env.local` (`SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD`), `next.config.ts` guard with the two DoubleJ refs, `package.json` `dev: next dev -p 8889`. | `npm run dev` boots against dev; a deliberate prod ref in `.env.local` makes the guard throw | edit files | 20 min |
| 2.3 | Backup tooling before any live migration: `DoubleJ/scripts/backup_prod_db.sh` + `pgurl.sh` from the module templates, `~/.doublej/backup.env` (MANUAL: session-pooler URL, port 5432), dest `~/Documents/WorkDocs/Clients/DoubleJ/db-backups`, log `doublej-backup.log`. Run once against the empty prod: must print `SUCCESS`. | `SUCCESS` line with a file present | — | 30 min |
| 2.4 | Migrations on **dev**: `cd DoubleJ && supabase init` (read the generated `config.toml` to confirm there is no second-migrations-directory option), `npx acorn-pos sync` (copies the module baseline into `supabase/migrations/` and renders `public/sw.js`), add `supabase/migrations/<later ts>_host_bootstrap.sql` from the template (`profiles`, `user_role`, `handle_new_user`, trigger), `supabase link --project-ref <dev>`, `supabase db push`. Then `psql "$DOUBLEJ_DEV_DB_URL"` proofs: `select record_sale(...)` twice with the same id posts once; `close_day` with an open tab raises; `day_expected` per-currency sums match a scripted set. | `supabase migration list` shows every file applied; the three proofs pass | `supabase db reset --linked` is unavailable on hosted; drop and recreate the dev project | 1 h |
| 2.5 | **MANUAL — accounts on dev.** Invite `owner-test@…` and `cashier-test@…` from the dashboard, set passwords via the emailed link (this is the invite template's first live test — record the outcome), then `update profiles set role = 'owner' where id = (select id from auth.users where email = 'owner-test@…')`. | Owner sees Settings and Stats; cashier is redirected from both | delete users | 20 min |
| 2.6 | Branding + config: `acorn-pos.config.ts` (`brand` from the owner's assets — MANUAL: name, logo, colours; placeholders until then), `storage.dbName = 'doublej-pos'`, `cacheName = 'doublej'`, `timeZone = 'Asia/Beirut'`, `currencies` per the owner's answer (default both), `paths { home: '/pos', login: '/login' }`, `auth.rolesSource` = `profiles`, `ports.cost = columnCostPort('unit_cost_usd')`, no stock port; `public/manifest.json` with `id: '/pos'` (chosen once, never changed) and icons; `npx acorn-pos mount && npx acorn-pos sync`; `BottomNav` entries `/pos`, `/pos/history`, `/day-close`, `/stats` (owner), `/settings` (owner); `AppShell` from the module's `PosOverview` for `/overview`. | `next build` clean; Lighthouse "installable" passes in `npm run preview` | edit config | 2 h |
| 2.7 | Menu: the owner's sections and products entered through `/settings/menu-sections` and `/settings/products` on dev (or from a CSV the owner supplies → a one-off `DoubleJ/supabase/seed/menu.sql` that is host data, not a migration). Prices in USD; `cost_usd` optional. | Menu renders on `/pos` with sections | truncate `products`, `menu_sections` on dev | 1–2 h with the owner |
| 2.8 | Smoke test on **dev** (Chrome, and once more with the DevTools "offline" toggle): sign in as cashier → open tab "T1" → add 3 items → mark 2 served → checkout in USD with a tip → quick sale in LBP at a rate → history shows both → `/day-close` as cashier: counts, per-currency variance preview, note on a non-zero variance → save → sign in as owner → review → reopen the tab → close shows stale → recount. Offline: airplane mode → quick sale → shows queued → back online → drained, appears in history. | Every step behaves as in the invariants doc; `ledger_entries` has `sale_revenue`, `tip`, `cash_variance` rows | `templates/reset-pos-data.sql` on dev | 1 h |
| 2.9 | **MANUAL — Cloudflare.** `npx wrangler login`; `wrangler.jsonc` name `doublej`, self-reference binding `doublej`; `npx wrangler secret put SUPABASE_SECRET_KEY` (prod key); optional custom domain in the dashboard (open question: whose domain). | `npx wrangler whoami` ok; secret listed | delete Worker | 30 min |
| 2.9b | **Soak on the owner's actual device against dev** for two or three service days (the offline engines are the one part no build verifies): PWA installed, real tabs, at least one deliberate offline stretch, one day-close per day. Log anything odd in `DoubleJ/DEBT.md`. | Owner reports no lost tab or sale; `tabs`/`sales` on dev match what was rung | — | 2–3 days elapsed |
| 2.10 | Prod database: backup (2.3) → `supabase link --project-ref <prod>` → `supabase db push` → owner + cashier accounts invited (MANUAL) → owner promoted by SQL → menu loaded (from 2.7's SQL or re-entered). | `supabase migration list` on prod matches dev; owner can sign in on the prod URL | restore from the 2.3 dump | 45 min |
| 2.11 | Deploy: `cd DoubleJ && npm run deploy`; repeat the 2.8 smoke test on the deployed URL, on the actual till device, including PWA install and one offline sale. | Smoke passes on prod; the PWA is installed on the till | `npx wrangler rollback` | 1 h |
| **2.12** | **DoubleJ is usable here.** Hand the till to the owner with the handover doc (2.13). | Owner completes one real day and one day-close unaided | — | — |
| 2.13 | Handover doc `DoubleJ/docs/handover-YYYY-MM-DD.md`: what the owner configures themselves (menu, sections, prices, the LBP rate per sale/close, staff accounts via Marwan), the daily routine (open tabs → checkout → day-close → owner review), what each banner means (queued, failed, needs attention, app updated), and what to send Marwan when something is wrong. Plus `DoubleJ/scripts/release.sh` and `refresh-dev.sh` from the templates with DoubleJ refs, the launchd plist installed (MANUAL). | Doc reviewed with the owner; `npm run release -- --dry-run` passes | — | 2 h |

### 5.3 Stage 3 — Mallool re-integration (planned only; not executed from Grove)

**Acceptance criterion:** Mallool behaves identically — same routes, same UI, same DB rows for the same actions, same offline behaviour on already-installed tills — verified by the tests below, then by Marwan's own use on Mallool dev with refreshed prod data, before a release.

**Prerequisites (all must exist before the stage starts):**
1. The consumption mechanism is decided (open question 1): a vendored `npm pack` tarball (recommended; `vendor/acorn-pos-<v>.tgz` + `file:` dependency, `transpilePackages`, Tailwind `@source` into `node_modules`), or Mallool joins the Grove workspace (`Grove/Mallool/`, history preserved via `git subtree add`; memory dir, launchd plist and `~/.mallool/backup.env` paths updated), or GitHub Packages.
2. Mallool's `CLAUDE.md` amended (text in §6, second block).
3. Golden replay test green (§7).
4. Schema-equivalence test green: the module baseline + Mallool's adoption migration, applied to an empty database, dumps schema-equal (normalised `pg_dump --schema-only` diff) to Mallool prod's current schema.
5. `@acorn/pos` at a tagged version with DoubleJ live on it for at least two weeks (one real host proving the module).

**Steps (sketch):** (a) `npx acorn-pos sync` copies the idempotent baseline into Mallool's migrations folder and it is **applied** (tables already exist and keep their extra columns; function bodies converge to the module's; `acorn_pos_settings` gets its row); then a Mallool adoption migration: backfill `sales.channel` (`order_id is not null → 'external'`, `tab_id is not null or exists (select 1 from tabs t where t.sale_id = s.id) → 'tab'`, else `'quick'`), the two inventory triggers, `record_handover`, `POST /api/handovers`; (b) install `@acorn/pos`, `npx acorn-pos mount`, delete Mallool's copies of the moved code (`lib/features/pos`, `lib/domain/{tabs,ledger,money}`, POS pages, POS routes, providers), keep `cost.ts` as the `CostPort`, wrap `onHandMap`/`demandByProduct` as the `StockPort`, point the demand handover at `/api/handovers`; (c) `lib/acorn-pos.ts` with `idbName 'mallool-pos'`, `swCacheName 'mallool'`, `paths.home '/overview'`, both currencies, `Asia/Beirut`, `legacyRedirects` for `/today` and the `/pos/tables`, `/pos/sale` redirects; `manifest.json` keeps `id: '/pos/tables'`; (d) run the full suite + the schema-equivalence and golden replay tests; (e) dev smoke on refreshed prod data; (f) backup → migrate → release per Mallool's `release.sh`.

**Mallool `CLAUDE.md` amendment needed:** the "One repo, one app, one DB. No git submodules or workspaces" rule becomes: "One app, one DB. The POS is consumed from `@acorn/pos` (Grove); Mallool owns hosts' concerns (auth, deploy, branding, the bakery domain) and the three ports (cost, inventory, handover). Boundaries inside Mallool are still ESLint-enforced; the module boundary is the package." The ADR's own revisit trigger fired: DoubleJ is the second deployable.

---

## 6. `CLAUDE.md` changes (Grove)

Apply in Stage 0 step 0.7. Section by section; unchanged sections are not listed.

1. **Status** → "Plan approved YYYY-MM-DD (`docs/acorn-pos-extraction-plan-2026-09-08.md`). Stage 0 done: repo, workspaces, docs snapshot. Next: Stage 1+2 as one pass on Marwan's go, starting with the packaging spike (plan §5.1 step 1.0)."
2. **Layout** → add `package.json`/`package-lock.json`/`.nvmrc` at the root, `.claude/agents/`, `docs/mallool/` (snapshot at v0.2.0), `Acorn/packages/pos/` (`@acorn/pos`), `Acorn/{README,REVIEW-LOG,DEBT}.md`, `DoubleJ/{README,REVIEW-LOG,DEBT}.md`, `DoubleJ/.env.example`. Replace "Git topology inside Grove is undecided" with "One git repo at the Grove root; npm workspaces; branches `main` and `development`; tags prefixed `acorn-pos-v*` / `doublej-v*`."
3. **Roles and boundaries** → replace the "The contract is written by the extraction plan; record it here once it exists" sentence with a summary of §3.4: what the module exports (pages, route handlers, providers, middleware helper, domain subpaths, auth, supabase clients, config, migrations + sync CLI, templates), what a host provides (Supabase project, auth config, `profiles` bootstrap, `AcornPosConfig`, mount manifest, root layout, shell/nav, manifest/icons/sw, deploy, backup and release scripts, optional SQL port overrides). Add: "Acorn POS = tabs + quick sale + sales + ledger + day-close + menu catalog + money. Customers, demand, inventory, production and the cost model are host concerns; the inventory and cost seams are ports." Add the layering rule: "Inside `@acorn/pos` four layers point one way: `core` (domain, offline engine, client API, pure flows — no React, no Next) → `server` → `react` → `pages`. Every invariant gate lives in core. A host may integrate at any level (full mount, components in its own pages, headless over core, or data-only); L3/L4 surfaces are exported and documented but not promised stable until a second UI consumer exists."
4. **Where Mallool's knowledge lives** → add "A verbatim snapshot of the POS docs at v0.2.0 (`02f8a6d`) is in `docs/mallool/`; the live copies in Mallool win on conflict."
5. **Stack** → confirm: Next 16.2.12 (pinned), React 19.2.4, TypeScript 5, Tailwind v4 (no config file; `@import "tailwindcss"`), zod 4, `idb` 8 + a hand-rolled service worker (no Dexie, no Serwist), vitest 3 + `fake-indexeddb` (Node env; no DOM or E2E infra), ESLint 9 flat config with boundary rules, npm 11 with workspaces, Node 22. Add the three-runtime env rule and the `.env.local`-overrides-both trap; the `next.config.ts` project-ref guard per host; `recharts` dropped. Packaging: `@acorn/pos` is TypeScript source consumed through `transpilePackages`; exactly one `package-lock.json`, at the Grove root; each host sets `outputFileTracingRoot` to the Grove root; no `@/` alias inside the package; peers only for `next`/`react`/`@supabase/*`/`zod`.
6. **Conventions** → add: release order (tests → `wrangler whoami` → linked ref is prod → dump → migrate → `--no-ff` merge → tag → deploy → push only on success); "never rebuild a live Postgres function from a partial read — use `pg_get_functiondef`, read it whole, diff"; "`revoke execute` must name PUBLIC and re-grant `service_role`"; "under the service-role client `auth.uid()` is null and RLS is skipped — pass actor ids explicitly"; "the SW dev flag is `/sw.js?dev=1`, never a hostname check; bump the cache name with any SW logic change"; "a dev port change must be mirrored into the Supabase Site URL and allow-list"; "module migrations (`_acorn_pos_` infix) are never edited in a host; hosts add later-timestamped migrations with `supabase migration new`; `npx acorn-pos mount --check && npx acorn-pos sync --check` run in every host's tests"; "hosts extend module tables with columns and triggers, never by replacing module functions."
7. **POS invariants to preserve** → correct the description: "The POS is tabs plus quick sale, checkout through `record_sale` into a ledger, a bill view and sales history (there are **no customer receipts**; Mallool's `/receipts` are supplier purchase bills and stay in Mallool), and an end-of-day close with per-currency drawer reconciliation. Offline-first: IndexedDB outbox and tab store, client-minted sale ids, one device / one seller." Point to `docs/mallool/pos-tabs-invariants-2026-09-01.md` and, from Stage 1, `Acorn/packages/pos/docs/invariants.md`.
8. **Out of scope** → add "A second concurrent till or kitchen screen (needs a real sync engine)" and "There is no Discord helper anywhere; the mention in Mallool's `CLAUDE.md` is stale."
9. **Open decisions** → remove: git topology, sequencing, packaging (workspace side), module boundary, inventory port. Keep, reworded: DoubleJ currency (assumed USD + LBP until the owner answers), name check (Acorn = the software brand; `acorn.mallool.com` = Mallool's deployment — confirm). Add: how Mallool consumes `@acorn/pos` (workspace vs registry vs tarball; decided at Stage 3), whether DoubleJ needs a second device at launch, DoubleJ trading hours vs the calendar business date.
10. **How to work here** → add `cd DoubleJ` runs on port 8889; `cd Acorn/packages/pos && npm test` for the module; `npm test` at the root fans out; Grove must never hold Mallool's project refs or DB URLs in any file.

---

## 7. Test-infra honesty

**Runs now, in Grove, on `npm test`** (vitest, Node env, `fake-indexeddb`; no DOM, no network, no Postgres):
- Everything moved from Mallool: 30-odd POS test files — pure domain (`dayClose`, `totals`, `schema`, `serverTab`, `classify`, `conflicts`, `tabsStore`, `tabSync`, `writeBatch`, `menuGroups`, `oversell`, `payment`, `dbError`, `roles`, `utils`), Supabase-fake service tests (`tabs/service`, `ledger/service`), IndexedDB suites (`outbox.db`, `sync.outbox.db`, `tabsStore.db`, `tabSync.attempt.db`, `attemptGate.db`), mock concurrency (`lock`, `sync.lockorder`, `tabSync.drain`, `attemptGate.race`). Bite-check: each was seen red in Mallool's rounds; after the move, one deliberate revert per suite family confirms they still bite in the new location.
- New in the module and re-exported for hosts from `@acorn/pos/testing`: `assertHostMounts` (every manifest route exists in the host `app/` with the right re-exports and the side-effect import, and no unknown file shadows a module route — bite: delete one host file), `assertMigrationsSynced` (bite: edit one copied SQL byte), `assertServiceWorkerSynced` (bite: edit `public/sw.js`), `assertMiddlewareMatcher` (bite: drop `sw.js` from the matcher); module-side `routeGates.test.ts` (bite: drop `role: 'owner'` from one route), `boundaries.test.ts` adapted to the package (bite: import `next/headers` from a `src/react` file, and `react` from a `src/core` file), `migrationsChecksum.test.ts` (bite: change a shipped file after release), `config.test.ts` (uninitialised singleton throws; `currencies.secondary` absent hides LBP — as a pure helper test, not a render test).
- The packaging spike (§5.1 step 1.0) is itself a verification, run once: it proves the build chain, not the code.
- Decoupling evidence that exists today and travels: every `src/core/**` suite (store, sync, outbox, flows, domain) already runs in Node with no React in the module graph — that is the proof the core is headless. New: the census test on `api.tabs` mutators (bite: drop `attemptGate` from one) and the layering rule in `boundaries.test.ts`. There is no test that a host-written UI honours the invariants — that is exactly why the gates move into core.
- Vacuity trap noted: `vitest.config.ts` includes `.test.ts` only; a `.test.tsx` would silently not run — the package config will include both globs.

**Runs after DoubleJ's dev database exists** (psql against DoubleJ dev, scripted in `DoubleJ/scripts/proofs/*.sql`, executed by hand; there is no SQL test runner in vitest):
- Idempotent replay of `record_sale`; `SALE_SUPERSEDED` after `reopen_tab`; `checkout_tab` `TAB_CHANGED`; `pay_tab_items` retry guard; `close_day` open-tab guard and per-currency variance (85,000 counted on a 90,000-rate day → 0/0); `amend_day_close` replaces the `cash_variance` row; the privilege posture (`set local role authenticated` → `permission denied` on every module function; `service_role` executes).
- Browser smoke (2.8) — manual, with Marwan's credentials; I can drive Chrome for it when signed in, but it is not automated and does not run in CI (there is no CI).

**Runs after Mallool re-integration (must exist before Stage 3 is safe):**
- **Golden replay**: a scripted input set (walk-in USD, walk-in LBP with tip, tab checkout with discount, split payment, reopen then re-checkout, `$0` comp handover, partial handover then cancel, all-clamped handover no-op, a day-close and a recount) applied to (a) Mallool's current schema and functions and (b) the module baseline + Mallool's adoption migration, on two scratch databases (`supabase start` locally — Docker 29 is installed — or two schemas on Mallool dev), then a normalised diff of `sales`, `sale_lines`, `ledger_entries`, `product_movements`, `order_items`, `orders.delivered_at`, `tabs`, `day_closes`. Bite: change one line of `record_handover`'s clamp.
- **Schema equivalence**: normalised `pg_dump --schema-only` of (b) versus Mallool prod (MANUAL dump by Marwan). Bite: drop one index from the baseline.
- Mallool's own suite green with the module installed; `mountManifest` and `routeGates` green in Mallool.

**No automated check at all** (stated so nobody assumes one): service-worker behaviour (`?dev=1`, cache eviction, redirect refusal), the offline drain end to end on a real device, PWA install identity (`manifest.id`), Cloudflare's post-disconnect execution (`RESOLVE_GRACE_MS`), UI rendering and layout (no component-test infra — adding jsdom + testing-library is a separate decision, not promised here), the invite email flow, and Supabase dashboard configuration (no `config.toml` exists; the checklist in `docs/mallool/auth-and-roles-2026-08-06.md` is followed by hand).

---

## 8. Appendix — restaurant gaps (list only)

For the DoubleJ owner conversation. Not a build list.

- **Second device / kitchen screen / runner's phone** — the architectural boundary: `sync_tab` whole-set replace + dirty-skip means a second writer deletes the first's work; needs a real sync engine (PowerSync/Electric/RxDB class) that Mallool never needed.
- **Table and seat service** — tabs are free-text labels; no floor plan, no seat, no covers count.
- **Modifiers / options** ("no onions", size, extras) — none; only custom off-menu lines with a label and price.
- **Kitchen tickets / courses / fire timing** — none; `delivered_qty` is the only kitchen-facing state ("a `preparing` state is a kitchen-ticket feature", tab-delivery doc).
- **Tax / VAT / service charge** — no tax fields anywhere; totals are tax-free; no fiscal receipt numbering.
- **Tips** — per-sale tip exists and is ledgered as a liability; no pooling, distribution, or per-staff attribution.
- **Split bills** — split by items exists (`pay_tab_items`); no split-by-amount, equal split, or partial payment against a total.
- **Payment methods** — cash only (USD/LBP); no card, no OMT/Whish, no tender/change calculation, no method column.
- **Discounts** — order-level `discount_usd` and `$0` lines; no per-line discount, promo codes, happy hour, or time-based pricing.
- **Refunds and voids** — reopen supersedes a sale; no partial refund, no void reason codes, no `created_by` attribution on sales or tabs (Mallool DEBT).
- **Shifts and multiple cashiers** — day-close is per calendar day, one drawer; no shift open/close, no per-cashier drawer, no attribution.
- **Business date past midnight** — `business_date = local calendar date`; a restaurant closing at 01:00 splits its night across two closes.
- **Customer receipts / printing** — none at all; no printer or cash-drawer kick integration.
- **Named customers, loyalty, credit accounts** — the POS has no customer reference; wholesale/credit tabs would need one.
- **Reservations / waitlist / takeaway / delivery channel** — none (Mallool's "orders" are bakery pre-orders).
- **Inventory for resale items** — the pool tracks produced goods only; no stock for drinks/ingredients on the POS side.
- **Reporting** — revenue, COGS, top products; no per-hour, per-server, per-table, or per-payment-method reports.
- **Language** — English UI only; no Arabic or RTL.
- **Users** — accounts invited from the Supabase dashboard; no in-app user management or password policy beyond 6 characters.

---

## 9. Open questions for Marwan

1. **Mallool's consumption path at Stage 3**: a vendored `npm pack` tarball (recommended: zero infrastructure, deliberate upgrades), Mallool joining the Grove workspace (moves Mallool under `Grove/`, simplest testing), or GitHub Packages? Nothing in Stage 0 forecloses this.
2. **Does DoubleJ need a second till, a kitchen screen, or a runner's phone at launch?** This is the one answer that changes the plan's shape.
3. **Currencies for DoubleJ**: USD + LBP (assumed) or USD only?
4. **DoubleJ trading hours**: does service run past midnight? If yes, the module needs a business-day cutover hour before DoubleJ's first close.
5. **Accounts and billing**: Supabase projects and the Cloudflare Worker in Marwan's accounts or the owner's? Who pays if either leaves the free tier?
6. **Domain and email**: what domain serves the app, and which domain sends auth emails (Resend needs a verified sending domain; SMTP must be set before templates can be edited)?
7. **Tax / service charge** at launch: none (assumed) or required?
8. **Payment methods** at launch: cash only (assumed)?
9. **Brand assets**: name as it should appear, logo/icons (192 and 512 px), colours.
10. **Cashier powers**: keep Mallool's posture (cashier may reopen a tab and amend tips; sale-date edits owner-only), or tighten for DoubleJ?
11. **Name check**: Acorn is the software brand and `acorn.mallool.com` is Mallool's deployment of it — confirm, or rename the Mallool domain later.
12. **Committing `.claude/agents/` in Grove** (Mallool ignores `.claude/` entirely) — fine?
13. **Plan-file name**: the prompt asks for `docs/acorn-pos-extraction-plan-2026-09-08.md`; the approval date may differ. Keep the 09-08 name (assumed).
14. **Decoupling depth**: is "layering enforced, gates in core, surface documented, stability promised later" enough for v0.1, or do you want a designed headless API (L3) as a Stage 1 deliverable? Assumed: the former.

---

## Addendum — answers to the open questions (2026-09-08)

| # | Marwan's answer | Effect on the plan |
|---|---|---|
| 1 | Explanation requested | Decision deferred to Stage 3 as planned |
| 2 | A second device: maybe in the future | Launch on one device; the one-device boundary stays; a sync engine is a future feature, not part of Stages 1–2 |
| 3 | USD and LBP | DoubleJ config `currencies.secondary = lbp` |
| 4 | Trades past midnight; a manual close was suggested | Stage 1 gains a business-day cutover; recommended design recorded in `CLAUDE.md` Open decisions, approach to be confirmed |
| 5 | Marwan's accounts; he recharges the owner | MANUAL steps stay with Marwan |
| 6 | Explanation requested | Open: app URL and the auth-email sending domain |
| 7 | Explanation requested | Assumed all-inclusive prices, no VAT or service line; confirm with the owner |
| 8 | Cash only | No payment-method work |
| 9 | Explanation requested | Placeholders acceptable until assets exist |
| 10 | Keep Mallool's posture | No role-gate changes for DoubleJ |
| 11 | Acorn is the brand | Name check closed |
| 12 | Copy and commit the agents | Done in Stage 0 |
| 13 | Fine | — |
| 14 | Yes | Layering enforced and gates in core at Stage 1; headless API later |

### Follow-up answers (2026-09-08, later)

| # | Marwan's answer | Effect on the plan |
|---|---|---|
| 4 | **Explicit open-until-closed** business day (cutover hour declined) | Stage 1 scope change, see below |
| 6 | `doublej.mallool.com`; no Acorn domain owned | Stage 2 steps 2.1 and 2.9: Site URL `https://doublej.mallool.com`, custom domain on the `doublej` Worker, Resend sender `noreply@mallool.com` reused. Pushback and caveat recorded in `CLAUDE.md` Decided |

**Business-day model (Stage 1 addition to §5.1 step 1.5 and step 1.6).**
- Module SQL: `acorn_pos_business_date(p_at timestamptz) returns date` — the most recent `business_date` present in `sales` with no `day_closes` row is the open day; if none, the local calendar date of `p_at` (via `acorn_pos_settings.time_zone`). `record_sale`, `checkout_tab`, `pay_tab_items`, `sync_tab` (tab open) stamp `business_date` on `sales`, `ledger_entries` and `tabs`; `close_day`, `amend_day_close`, `day_expected` and `mark_day_close_stale` key on the column; `amend_sale_date` sets `business_date` explicitly and moves `occurred_at` with it; the open-tab guard in `close_day` becomes `tabs.business_date = p_business_date and status = 'open'`.
- Module UI: the POS banner shows "Day <date> still open" once the calendar date has moved past the open day; the day-close page defaults to the open day; a same-date sale after a close keeps today's behaviour (the close is stale-flagged; recount repairs it).
- Tests: pure `businessDateOf` helper tests (bite: a sale at 01:30 after an unclosed day lands on that day; the same sale after a close lands on the new date); SQL proofs on DoubleJ dev; a golden-replay case for Mallool showing calendar-date equivalence when no day spans midnight.
- Rough cost: +1 day in Stage 1.

### Domain update (2026-09-08, later)

`techycorn.com` was available on RDAP for `.com`, `.io`, `.net`, `.app` and `.dev`; Marwan is
buying `techycorn.com`. Supersedes the `doublej.mallool.com` choice above: DoubleJ at
`https://doublej.techycorn.com`, auth email from `noreply@techycorn.com` via Resend. Stage 2
steps 2.1 and 2.9 use these values; nothing in Stage 1 waits on the purchase.

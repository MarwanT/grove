# Grove — Acorn and its deployments

## What this is

Grove is the workspace for Marwan's own software products. It holds two subprojects:

- **Acorn** — a platform of modules that integrate together. The first module is
  **Acorn POS**, extracted from the POS built inside the Mallool app.
- **DoubleJ** — a restaurant owned by a friend of Marwan's. A separate app that
  integrates Acorn POS with a restaurant menu. It is the first external deployment
  and the **current priority**: DoubleJ's POS in daily use comes first.

A third project lives outside Grove and is central to both:

- **Mallool** — the artisan bakery and café app, in production at
  `https://acorn.mallool.com`. Repo: `/Users/marwantutunji/Workspace/Client/Mallool`
  (app code in `MalloolApp/`). It is the **source** of the POS. From Grove it is
  **read-only**: never edit, commit, or touch its databases from here. Eventually
  Mallool consumes Acorn POS as a module and must behave exactly as it does today.

## Status (2026-09-08)

Plan approved 2026-09-08: `docs/acorn-pos-extraction-plan-2026-09-08.md`; Stage 1 planned in
`docs/acorn-pos-stage1-plan-2026-09-08.md` and **done**: `feature/stage1-acorn-pos` (the
package with its four layers, the SQL baseline and 14 proofs, the `acorn-pos` CLI, the
templates, the docs; DoubleJ fully mounted and building) was merged `--no-ff` into
`development` on 2026-09-09 after review round 1 (3 major, 7 medium, 9 minor — all in-scope
items fixed; see the two `REVIEW-LOG.md`). The contract as landed:
`docs/acorn-pos-contract-2026-09-08.md` → `Acorn/packages/pos/docs/*.md`.

Stage 2 (plan §5.2) is in progress; its first slice (`feature/stage2-doublej`, 15 commits) was
merged `--no-ff` into `development` on 2026-09-15 after review round 3 (0 major, 4 medium,
7 minor — all fixed), and the deployed Worker is built from `development`. On that slice: the
production project is wired and linked, the local dev stack is the dev database, the smoke
test passed locally (four defects fixed), the menu is seeded from the owner's PDF, and the
baseline plus the host bootstrap were pushed to production on 2026-09-14 after a backup, and
the Worker `doublej` was deployed the same day at `https://doublej.balloota.com` (secret set,
custom domain attached). On 2026-09-15 the two invited accounts were promoted to owner and the
full smoke ran on production in Marwan's session (two more defects fixed and redeployed);
the test rows were wiped after a backup. Next: the owner's soak on the till, the data reset
before the first real service, go-live, the handover doc and the nightly backup job.
Stage 3 (Mallool) is planned in detail: `docs/acorn-pos-stage3-plan-2026-09-15.md` (approved
2026-09-15; the §12 answers on 2026-09-26: all fifteen visible deltas accepted, backups daily at
04:00, no soak gate — DoubleJ has been in real service since 2026-09-15). G0 ran on 2026-09-26:
`main` created, `acorn-pos-v0.1.0` and `doublej-v0.1.0` tagged on `f69019d` (the deployed DoubleJ
build), everything pushed to `origin`. The Grove slice (`feature/stage3-module`: the tarball spike
`docs/acorn-pos-tarball-spike-2026-09-26.md`, the CLI running from `node_modules`, `acorn-pos.json`,
the render flags, the exported request helpers, `docs/releasing.md`, the release and candidate
scripts) was merged after review round 4 (0 major, 6 medium, 9 minor — all fixed) and released on
2026-09-26 as `acorn-pos-v0.2.0` (`4cff574`; the tarball in `Acorn/dist/`, sha256 `40c97951…`).
**Grove's part of Stage 3 is done.** The Mallool part runs from a Mallool session with the prompt
`docs/PROMPT-mallool-stage3-2026-09-26.md`; a module change it needs comes back as a feature
branch, a candidate tarball and a release (`Acorn/packages/pos/docs/releasing.md`). Update this
file as decisions land.

## Layout

```
Grove/
├── CLAUDE.md               # This file. Read by every session started here.
├── package.json            # npm workspaces root. The ONLY package-lock.json lives here.
├── .nvmrc                  # Node 22.
├── .claude/agents/         # code-reviewer, Explore (copied from Mallool; committed here).
├── docs/                   # Dated documents (YYYY-MM-DD). Prompts, plans, contracts.
│   └── mallool/            # Verbatim snapshot of Mallool's POS docs at v0.2.0 (02f8a6d).
├── Acorn/                  # The module platform. README, REVIEW-LOG.md, DEBT.md.
│   └── packages/pos/       # @acorn/pos: src/{core,server,api,react,pages}, supabase/{migrations,proofs},
│                           # bin/acorn-pos.mjs, assets/sw.js, templates/, docs/, scripts/db-proofs.sh.
└── DoubleJ/                # The restaurant host app (package `doublej`): the mounted routes, lib/acorn-pos.ts,
                            # middleware.ts, tests/acorn-pos.contract.test.ts, scripts/ (rendered), supabase/migrations/
                            # (synced baseline + host bootstrap). README (env conventions), REVIEW-LOG.md, DEBT.md.
```

Git: one repository at the Grove root. Branches `main` (released) and `development`
(integration); feature branches off `development`; `--no-ff` merges. Tags are prefixed per
release line: `acorn-pos-v*`, `doublej-v*`. Remote `origin` = `git@github.com:MarwanT/grove.git`
(2026-09-26): `main`, `development` and the tags are pushed; every release script pushes; a feature
branch is pushed when its review round starts.

## Roles and boundaries

- **Acorn POS is a module, not an app.** Acorn POS = tabs + quick sale + sales + ledger +
  day-close + menu catalog + money. Customers, demand (pre-orders), inventory, production
  and the cost model are host concerns; the inventory and cost seams are ports.
- **Module contract** (summary; full text in `Acorn/packages/pos/docs/contract.md`,
  designed in the plan §3.4). The module exports: pages (Server Components),
  API route-handler modules, React providers and components, the `core` (domain services,
  the offline engine, the client API, pure flows), `authedRoute` and role guards, Supabase
  client factories, a middleware helper and matcher, the route manifest, host test helpers,
  baseline migrations plus the `acorn-pos mount|sync --check` CLI, a service-worker
  template, and host templates (bootstrap SQL, scripts, manifest). A host provides: its
  Supabase project and auth configuration, the `profiles` bootstrap, an `AcornPosConfig`
  (`brand`, `timeZone`, `currencies`, `paths`, `auth.rolesSource`, `ports.cost`, optional
  `ports.stock`), the generated mount files, its root layout, shell and nav,
  `manifest.json`, icons and the synced `sw.js`, deploy, backup and release scripts, and
  optionally host migrations that extend module tables (columns, triggers) and a
  `record_handover` wrapper.
- **Four layers inside `@acorn/pos`, one direction:** `core` (no React, no Next) →
  `server` → `react` → `pages`. Every invariant gate lives in `core`. Ports are parameters
  of core services; only the server layer reads the config singleton. Hosts may integrate
  at any level — full mount, components in their own pages, headless over `core`, or
  data-only. The headless surfaces are exported and documented but not promised stable
  until a second UI consumer exists.
- **Hosts own auth, deployment, and branding.** DoubleJ and Mallool are hosts.
- **Bakery-only concerns stay in Mallool**: production, recipes, flour compositions,
  ingredient costing, bake scheduling, the sheet migration, demand and pre-orders,
  customers and subscriptions, supplier receipts.
- **Tie-breaker for every design call**: the path that gets DoubleJ live soonest
  without making the module extraction or the Mallool re-integration harder. When
  those conflict, surface the conflict rather than picking silently.

## Where Mallool's knowledge lives (read by absolute path; nothing auto-loads)

- `/Users/marwantutunji/Workspace/Client/Mallool/CLAUDE.md`
- `/Users/marwantutunji/Workspace/Client/Mallool/docs/`, in particular
  `architecture-modularity-2026-07-15.md`, `pos-tabs-invariants-2026-09-01.md`,
  `tab-delivery-2026-08-25.md`, `day-close-2026-08-07.md`, `rbac-2026-08-10.md`,
  `auth-and-roles-2026-08-06.md`, `order-reservations-2026-07-21.md`
- A verbatim snapshot of those docs, plus `assessment-2026-07-14.md` and Mallool's app
  README, taken at v0.2.0 (`02f8a6d`), is in `docs/mallool/`. The live copies in Mallool
  win on conflict; `docs/mallool/README.md` names two stale status headers.
- Mallool's Claude memory:
  `/Users/marwantutunji/.claude/projects/-Users-marwantutunji-Workspace-Client-Mallool/memory/`
  (start with `MEMORY.md`). Facts that Acorn or DoubleJ depend on are copied into
  Grove's `docs/` or into this file, so cold sessions here never need to guess. The
  harvest (carried over / left behind, with reasons) is in the plan §3.6.

## Stack (confirmed against Mallool at v0.2.0)

- Next.js 16.2.12 (pinned) App Router, React 19.2.4, TypeScript 5, Tailwind v4 (no config
  file; `@import "tailwindcss"` in `globals.css`), zod 4, `lucide-react`.
- Offline: `idb` 8 over IndexedDB plus a hand-rolled service worker. No Dexie, no
  Serwist (older notes say otherwise; the code disagrees).
- Tests: vitest 3 in the Node environment with `fake-indexeddb`. No DOM or component
  test infrastructure, no E2E. ESLint 9 flat config with boundary rules pinned by a test
  that reads the computed config.
- Supabase: Postgres, auth, RLS. New-style publishable/secret keys; env var names
  `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`.
  Every data call goes through the secret-key server client; RLS is enabled with zero
  policies and DML on every table is granted to `service_role` explicitly (never default
  privileges — they differ between Supabase images); authorization is TypeScript at
  `authedRoute`/`requireRole`. Under that client
  `auth.uid()` is null and policies are skipped — actor ids are explicit parameters.
- Migrations via the Supabase CLI, `<YYYYMMDDHHMMSS>_name.sql`, `supabase db push`. Each
  host has its own Supabase project with a dev/prod split: `.env.development` and
  `.env.production` hold the project wiring **including the per-environment
  `SUPABASE_SECRET_KEY`**; `.env.local` holds tooling secrets only (`SUPABASE_ACCESS_TOKEN`,
  `SUPABASE_DB_PASSWORD`) because it loads in both environments and overrides both.
  Three runtimes: `next dev` reads `.env.development`; a deployed Worker gets
  `NEXT_PUBLIC_*` baked from `.env.production` at build and secrets from
  `wrangler secret put`; `npm run preview` reads `.dev.vars`. Each host's `next.config.ts`
  fails the build if the URL points at the wrong project ref.
- Deploy: Cloudflare Workers via `@opennextjs/cloudflare`, one Worker per host. The auth
  guard is an edge `middleware.ts`; Next's `proxy.ts` is Node-only and OpenNext cannot
  deploy it.
- Packaging: npm 11 workspaces, Node 22. `@acorn/pos` is TypeScript source consumed
  through `transpilePackages`; no `@/` alias inside the package; `next`, `react`,
  `@supabase/*` and `zod` are peer dependencies; each host sets `outputFileTracingRoot`
  to the Grove root. `recharts` was unused in Mallool and is dropped.
- Roles: `owner` and `cashier`, in a host-owned `profiles` table (default `cashier`).
  Public signup disabled; accounts are invited from the Supabase dashboard; the first
  owner is promoted by SQL.

## Conventions (carried from Mallool; apply in every subproject)

- **Back up before ANY database change.** Before a migration or a data-mutating
  script on a live database, dump the whole database to a timestamped, gitignored
  backup and confirm it logged `SUCCESS` with a non-trivial size. DoubleJ needs its own
  backup script before its first migration on a live database. Backups hold business
  data; never commit them.
- **Release order** (from Mallool's `release.sh`): tests → `wrangler whoami` → the linked
  Supabase ref is prod → dump → migrate → `--no-ff` merge to `main` → tag → deploy →
  push only if the deploy succeeded. Database before app, always.
- **Workflow: INVESTIGATE → PLAN → approval → IMPLEMENT.** No code before approval.
- **Plans** carry a full disposition table (every item gets a row, deferrals
  included), a "Challenge points" self-audit (each judgment call with its
  alternative, recommendation, and cost), and test-infrastructure honesty (never
  promise a test the repo cannot run; name each test's bite-check).
- **Commits**: small and logical, imperative subject, no `Co-Authored-By` footer.
  **Never push without being asked.**
- **Merges** into the integration branch are always `--no-ff`, never a fast-forward.
- **Review rounds**: one line per round appended to the subproject's `REVIEW-LOG.md`
  (`Round N | what was reviewed | major: X | medium: Y | minor: Z`), reported verbatim.
  Never advise when to stop reviewing or comment on trends. Out-of-scope observations
  go one line each into the subproject's `DEBT.md` with a reason, never fixed inline.
- **Docs** in `docs/` are dated and superseded, never deleted. `REVIEW-LOG.md` and
  `DEBT.md` live undated at each subproject root.
- **Terminology**: "order" is the parent; "item" is one line of it. Use these in chat
  and UI copy. Do not rename code identifiers to match.
- **Currency**: USD canonical, LBP optional per host, the rate captured per row, and a
  per-currency drawer reconciliation at day-close (each currency in its own units; never
  reconcile through a USD total). Acorn POS stays currency-aware.
- **Postgres**: never rebuild a live function from a partial read — take
  `pg_get_functiondef`, read it whole, diff before and after. `revoke execute` must name
  `PUBLIC` and re-grant `service_role` in the same statement. Module migrations carry the
  `_acorn_pos_` infix and are never edited in a host; hosts add later-timestamped
  migrations with `supabase migration new` and extend module tables with columns and
  triggers, never by replacing module functions.
- **Service worker**: the dev flag is `/sw.js?dev=1`, never a hostname check; bump the
  cache name with any SW logic change. A dev port change must be mirrored into the
  Supabase project's Site URL and redirect allow-list.
- **Host tests**: every host's vitest suite calls the five assertions from
  `@acorn/pos/testing` (`tests/acorn-pos.contract.test.ts`); the fix for any drift is
  `npx acorn-pos mount` / `sync` / `render`, never a hand edit of a generated file.
- **SQL changes**: `Acorn/packages/pos/scripts/db-proofs.sh` (Docker) before every commit
  that touches the baseline or the proofs; the result goes in the commit message. Shipped
  migrations are immutable (`CHECKSUMS`); a change is a new file.
- **How Marwan works**: he is a software-fluent collaborator who makes the
  architectural calls himself. Present options with tradeoffs. Push back on his ideas;
  he has asked for it explicitly. When he reaffirms a decision after pushback, it is
  decided.

## POS invariants to preserve

The POS is tabs plus quick sale, checkout through `record_sale` into a ledger, a bill
view and sales history, and an end-of-day close with per-currency drawer reconciliation.
There are **no customer receipts**; Mallool's `/receipts` are supplier purchase bills and
stay in Mallool. Offline-first: an IndexedDB outbox and tab store, client-minted sale ids
as idempotency keys, a durable payment-attempt lock, and **one device, one seller**. The
invariants are written up in `docs/mallool/pos-tabs-invariants-2026-09-01.md` (and, from
Stage 1, `Acorn/packages/pos/docs/invariants.md`), with the day-close rule in
`docs/mallool/day-close-2026-08-07.md`.

## Out of scope for now

- Acorn modules other than POS. A standalone Ledger module splits out only when a second
  writer family appears (Mallool's expenses).
- The Mallool-side execution of Stage 3. Grove ships the module and the session prompt; the
  adoption runs from a Mallool session that reads Grove and writes nothing into it.
- A second concurrent till, kitchen screen or runner's phone: that needs a real sync
  engine the module does not have.
- Restaurant features the bakery POS lacks (table or seat service, modifiers, kitchen
  tickets, VAT, tips handling beyond what exists, split bills beyond split-by-items,
  card payments). Listed in the plan §8 for the conversation with the DoubleJ owner,
  not built yet.
- There is no Discord helper anywhere; the mention in Mallool's `CLAUDE.md` is stale.

## Decided (2026-09-08)

- Sequencing: extract through DoubleJ — Stages 1 and 2 are one pass; Mallool last.
- Git topology: one repo at the Grove root, npm workspaces. `.claude/agents/` is committed.
- Module boundary: tabs + sales + ledger + day-close + menu catalog + money; ports for
  cost and stock; the order-handover path is a Mallool wrapper around the module's
  `record_sale`.
- Inventory: a port (host triggers on module tables in SQL; an optional `StockPort` in
  TypeScript), not part of the module.
- Schema: a fresh idempotent baseline owned by the module; Mallool's 68 migrations are
  history, not a build script.
- UI and logic decoupled: four layers, gates in `core`, four integration levels. The
  layering is enforced from Stage 1; a designed headless API waits for a second UI consumer.
- DoubleJ launches on **one device**. A second till or kitchen screen is a possible future
  feature and needs a real sync engine; the one-device boundary stays.
- DoubleJ currencies: **USD and LBP**. Payment methods: **cash only**.
- Cashier powers: Mallool's posture (a cashier may reopen a tab and amend tips; sale-date
  edits are owner-only).
- Accounts: the Supabase projects and the Cloudflare Worker live under Marwan's accounts;
  he pays and recharges the owner.
- Name: Acorn is the software brand; `acorn.mallool.com` is Mallool's deployment of it.
- **Business day = explicit open-until-closed** (decided 2026-09-08 after pushback; the
  cutover-hour alternative was declined). A business day starts with the first sale after
  the last close and ends at `close_day`; a sale after midnight before the close belongs to
  the open day, a sale after the close starts a new day dated by the local calendar. Every
  `sales`, `ledger_entries` and `tabs` row is stamped with its `business_date` at write time
  by the module's SQL; `day_expected`, `close_day`, the stale trigger and `amend_sale_date`
  key on that column, not on `occurred_at::date`. The exact rule (open day first, then
  only closes of days that had activity, then the local date) is in
  `Acorn/packages/pos/docs/migrations.md`; the proofs found and fixed the gap-day case. Accepted hazard: a forgotten close lets
  the next day's trade pile onto the open day; mitigations are a "day <date> still open"
  banner on the POS after midnight and the close screen defaulting to the open day. For a
  host that closes before midnight (Mallool) the rule reduces to the calendar date, which
  is what the Stage 3 golden replay must show.
- **Domain (decided 2026-09-10, supersedes the `techycorn.com` plan)**: Marwan bought
  `balloota.com` on Cloudflare Registrar. DoubleJ runs at `https://doublej.balloota.com` on
  the `doublej` Worker (custom domain attached to the Worker at deploy; Cloudflare writes the
  DNS record). Mallool moves from `acorn.mallool.com` to `mallool.balloota.com` later, not
  from Grove. Auth email goes through Resend from `noreply@balloota.com` (domain verified in
  Resend, its DNS records in Cloudflare, done before the Supabase email templates are set).
  Caveat unchanged: the app origin is sticky — every till's offline queue and PWA install are
  bound to it, so the subdomain is chosen once.
- **Supabase plan (decided 2026-09-10)**: Free tier, which allows two projects per account.
  Both are production: Mallool prod and DoubleJ prod (created 2026-09-10). Mallool's hosted
  dev project was deleted; both hosts' dev databases run on the local Supabase CLI stack
  (Docker). Consequences: the "DoubleJ Dev" project in plan §5.2 steps 2.1–2.8 is the local
  stack; the owner's soak test (2.9b) runs against prod before go-live and the data is wiped
  with `scripts/reset-pos-data.sql` before the first real service; managed backups do not
  exist on Free, so the nightly dump from Marwan's Mac is the backup — the upgrade trigger
  for Pro (~$35/month for the two prods) is wanting backups that do not depend on that Mac.
  Mallool's `refresh-dev.sh` needs re-pointing at a local stack: Mallool work, not Grove's.
- **Two hosts (decided 2026-09-15, Stage 3 plan §3; rules in `Acorn/packages/pos/docs/releasing.md`)**:
  Mallool consumes `@acorn/pos` as a vendored `npm pack` tarball (`file:vendor/acorn-pos-<v>.tgz`),
  never by joining the workspace. `Acorn/packages/pos/package.json` `version` is the truth; a
  release is `Acorn/scripts/release-pos.sh` (bump, `--no-ff` into `main`, tag `acorn-pos-vX.Y.Z`,
  pack into the gitignored `Acorn/dist/`, push). The level rule replaces 0.x semver: PATCH =
  reinstall; MINOR = reinstall + `sync`/`mount`/`db push`; MAJOR = a hand-written host file or
  host data changes. **Module work stays on its feature branch until both hosts are green**
  (root suite, proofs when SQL changed, a DoubleJ build, a Mallool candidate check on an `-rc`
  tarball from `Acorn/scripts/pack-candidate.sh`), so `development` is releasable for either host
  on any day. DoubleJ deploys only through its `scripts/release.sh` from `main` (tag
  `doublej-v*`); a DoubleJ release takes whatever `development` holds. The workflow is split:
  module changes in a Grove session, Mallool changes in a Mallool session with Grove added
  read-only; the tarball is the only handoff.

## Open decisions

- Tax and service charge: assumed all-inclusive menu prices with no VAT or service line at
  launch; confirm with the owner.
- Brand assets: display name, a square logo (192 and 512 px), an accent colour.
  Placeholders are fine — icons can change later, the manifest `id` cannot.

## How to work here

- Start sessions in `Grove/`. Add `--add-dir /Users/marwantutunji/Workspace/Client/Mallool`
  when the task reads Mallool. Grove must never hold Mallool's project refs or database
  URLs in any file.
- `npm install` and `npm test` at the root fan out to the workspaces. Run subproject
  commands from the subproject directory: `cd DoubleJ` (dev server on port **8889**),
  `cd Acorn/packages/pos && npm test` for the module.
- Steps that create external resources or need credentials (Supabase project,
  Cloudflare Worker, secrets, DNS, the DoubleJ owner's accounts) are always MANUAL,
  written out for Marwan to do. Never attempt them.
- A module change found while working on Mallool: Grove session → feature branch → the merge
  gate → `pack-candidate.sh` → Mallool tests it on a Mallool feature branch → merge →
  `release-pos.sh` → Mallool vendors the release. DoubleJ's production is untouched until its
  own release. A Grove session may `git clone` Mallool into the scratchpad to spike; nothing else.

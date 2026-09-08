# Plan the Acorn POS extraction and the DoubleJ host

Run this in **plan mode**. Explore and plan first; nothing changes until I approve
the plan. Read `CLAUDE.md` in this directory first; it defines Grove, Acorn, DoubleJ,
and Mallool's role.

## Where things are
- This workspace: `/Users/marwantutunji/Workspace/Client/Marwan/Grove/`. `Acorn/` and
  `DoubleJ/` exist and are empty. `CLAUDE.md` exists and must be **updated** by the
  plan, not replaced wholesale: keep its structure, fill in decisions, correct anything
  the code proves wrong.
- Mallool: `/Users/marwantutunji/Workspace/Client/Mallool` (app in `MalloolApp/`).
  **Read-only.** No edits, no commits, no DB changes there.
- Mallool's memory:
  `/Users/marwantutunji/.claude/projects/-Users-marwantutunji-Workspace-Client-Mallool/memory/`.
  Read `MEMORY.md`, then every file. Harvest POS and platform facts (tabs, day-close,
  receipts, RBAC, auth, multi-env deploy, backups, dev environment, data-model
  decisions) and working-style facts. List what you carried over into Grove and what
  you deliberately left behind, with reasons. Nothing the POS depends on may be lost.

## Mallool code to read, under `MalloolApp/`
- `CLAUDE.md` at the repo root, and the docs named in Grove's `CLAUDE.md`
- POS UI: `app/(pos)/pos`, `app/(pos)/demand`,
  `app/(protected)/{overview,receipts,settings,stats}`, `components/`
- POS logic: `lib/features/pos`, `lib/domain/{tabs,orders,ledger,money,products,inventory}`
- API: `app/api/{tabs,sales,receipts,day-closes,menu-sections,stores,products,customers,sign-out}`
- Auth: `lib/auth`, `middleware.ts`, `app/(auth)`
- Boundaries and tests: `eslint.config.*`, `lib/boundaries.test.ts`, other `*.test.ts`
- Schema: `supabase/migrations/` (68 files) and the seed SQL
- Packaging and deploy: `package.json`, `next.config.*`, `wrangler.jsonc`, `scripts/`,
  env var names in `.env.local` (names only, never values)

## Ground rules
- **Push back.** My starting ideas below are hypotheses to test against the code, not
  requirements. Where the code disagrees, say so plainly and say what changes.
- Tie-breaker: the path that gets DoubleJ live soonest **without making the module
  extraction or the Mallool re-integration harder**. Show conflicts; don't hide them.
- Steps that create external resources or need my credentials are marked **MANUAL**
  with exact instructions for me. Never attempt them.
- After approval, execute **Stage 0 only**, then stop for my review. Later stages
  proceed on my explicit go.
- State assumptions and proceed; collect open questions for me at the end.

## My starting ideas (challenge each one)
1. Extract Acorn POS first, build DoubleJ on it, then plug it back into Mallool.
2. Mallool's code is the right starting point for Acorn POS, rather than a fresh POS
   informed by it.
3. "POS" is the right first module boundary. (Or does it drag Ledger, money, products,
   and tabs with it, making the real first module bigger?)
4. Mallool can consume Acorn POS and run exactly as today.
5. Mallool's schema and its 68 migrations are reusable as the module's schema.
6. One workspace with two subprojects is the right topology. Decide the git layout:
   one repo at the Grove root, a repo per subproject, or none at the root. Say how
   Mallool, a separate repo, consumes Acorn later: published package, git dependency,
   or path.
7. A bakery POS is a good fit for a restaurant.

For each: agree or disagree, the evidence, and what it changes in the plan.

## The plan must contain

### 1. Findings
- **Dependency map**: screens → feature module → domain modules → DB tables, Postgres
  functions, triggers, RLS policies.
- **Disposition table**: one row per item, one-line reason, four buckets:
  **Acorn POS** / **Host provides** (say what Mallool and DoubleJ each supply) /
  **Mallool only** / **Drop**. Cover route groups, `lib/` modules, API routes, DB
  objects, migrations, scripts, settings sections.
- **The ambiguous middle, resolved explicitly**: the Inventory spine (a port each host
  implements, or part of the module?); the Ledger (inside Acorn POS, or a separate
  Acorn module the POS depends on? Day-close and receipts cannot be separated from
  selling; draw the line); demand and reservations (`app/(pos)/demand`); customer kinds
  (`individual | internal | wholesale | staff`) and subscriptions.
- **Module contract**: what Acorn POS exports and what a host must provide. Be
  concrete: Next.js App Router route files must live in the host's `app/`, so how do
  packaged pages and handlers get mounted? How does a module ship migrations a host
  applies, and who owns schema and RLS?
- **Mallool-specific assumptions** a restaurant would trip over: bakery vocabulary,
  seeded customers (Mallool, Marwan, Khalil), USD/LBP and the per-currency day-close
  rule, PWA manifest and branding, the Discord helper, backup script paths, DEV/prod
  Supabase wiring, hard-coded store or role assumptions.
- **Memory harvest**: carried over / left behind.

### 2. Decisions
Each as an options table on shared axes, then a recommendation with the tradeoff
stated.
- **Sequencing**: S1 extract Acorn POS first, then DoubleJ, then Mallool; S2 start
  DoubleJ as a fork-and-strip of Mallool to go live fast, extract Acorn POS later from
  that smaller codebase, Mallool last; or another you find better. Axes: time until
  DoubleJ is in daily use; rework the later stages need; risk carried into the Mallool
  re-integration; how a POS bugfix reaches both hosts afterwards.
- **Packaging**: package manager and workspaces; how DoubleJ depends on Acorn
  (workspace dependency versus published); how Mallool depends on it later; one
  Cloudflare Workers deploy per host.
- **Git topology**, from idea 6.

### 3. Execution plan
Numbered steps in stages. Every step has: what to do, with exact paths, commands, or
SQL in fenced blocks where known; what "done" looks like, a concrete check; how to
back out; a rough time.
- **Stage 0 — fill in the scaffold**: git layout applied, tooling, `.gitignore`, env
  conventions, README per subproject, the Mallool POS docs copied into `docs/`, the
  approved plan saved as `docs/acorn-pos-extraction-plan-2026-09-08.md`, and
  `CLAUDE.md` updated with every decision made. **Stop here for my review.**
- **Stage 1 — Acorn POS**: the extraction, the module contract implemented,
  migrations shipped, tests.
- **Stage 2 — DoubleJ**: host app mounting Acorn POS; restaurant menu; auth and RBAC
  for owner + cashier; branding and PWA; MANUAL steps for the new Supabase project,
  Cloudflare Worker, and secrets; DB baseline; a backup script before the first live
  migration; a manual smoke test proving sell → receipt → day-close; handover to the
  DoubleJ owner (menu, store, users, what they configure themselves). **Mark the exact
  step where DoubleJ is usable.**
- **Stage 3 — Mallool re-integration, planned only**: acceptance criterion "Mallool
  behaves identically"; prerequisites; what tests must exist first; the amendment
  Mallool's `CLAUDE.md` needs to its "one repo, one app, no workspaces" rule.

### 4. `CLAUDE.md` changes
The exact edits to Grove's `CLAUDE.md`: decisions moved out of Open decisions, the
module contract summary, stack confirmations, anything the code proved wrong.

### 5. Test-infra honesty
What can be verified now, after DoubleJ's first deploy, after Mallool re-integration,
and what has no automated check at all. What tests must exist before Stage 3 is safe.

### 6. Appendix: restaurant gaps (list only, don't design)
Features a restaurant POS likely needs that the bakery POS lacks: table or seat
service, modifiers, kitchen tickets, VAT, tips, split bills, and whatever else you
find. One line each. For my conversation with the DoubleJ owner, not a build list.

### 7. Open questions for me

## Plan-file layout
1. Summary, ten lines at most
2. Challenge points: my seven ideas, a verdict for each
3. Findings
4. Decisions: sequencing, packaging, git topology
5. Execution plan by stage
6. `CLAUDE.md` changes
7. Test-infra honesty
8. Appendix: restaurant gaps
9. Open questions for me

In chat when the plan is ready: a short summary and the three strongest pushbacks.
The detail goes in the plan.

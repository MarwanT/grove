# Architecture decision — code organization & module boundaries

> **Status:** Accepted (2026-07-15). Applies to the `MalloolApp/` codebase from
> Phase A onward. Supersedes nothing; it makes explicit a convention the two-spine
> plan (`assessment-2026-07-14.md`) implied but never stated.

## Context

The app is growing from a made-to-order bread tracker into three things at once —
a **POS**, a **production planner**, and a **financial source of truth**. The
temptation is to split those three into isolated subsystems (separate folders, or
even git submodules) with a `shared/` folder underneath.

That split fights the architecture. The big plan's non-negotiable is that there are
**two shared spines — Inventory (goods in/out) and the Ledger (money in/out)** — and
that *everything else is a module over them*. POS, production, and finance are not
independent subsystems; they are **views and writers on the same two spines**. The
defining transaction — a walk-in sale — at once removes stock (Inventory), takes
cash (Ledger), and may fulfil an order (demand). That one event crosses all three
"areas" simultaneously.

So a top-level `POS | Production | Finance | Shared` split would push the most
important, most transactional logic into the *seams between modules* — recreating
the "shallow apps that never reconcile" failure the plan exists to avoid, just
inside one repo. And whatever holds Inventory + the Ledger (which all three need)
would land in `shared/` — meaning `shared/` is actually the application and the
three "main" folders are thin shells. That is the boundary drawn at the wrong
altitude.

The drivers behind wanting structure are legitimate: **code navigation / keeping the
new architecture from tangling with retiring legacy**, and **enforcing boundaries so
the areas can't rot into a monolith**. Both are achievable inside one repo without
any repo-topology change. The drivers that *would* justify heavier tooling — a second
deployable app, or independent release cadences — are explicitly **not** present.

## Decision

**Organize the app package-by-domain, as a domain core with feature modules that
depend inward on it. One repo, one app, one database. No submodules, no
workspaces.** Enforce the boundaries with an ESLint import rule, not repo topology.

### The two rules that matter

1. **Dependencies point inward only.** Feature modules (`pos`, `production`,
   `finance`) may import the domain core — **never each other**. No feature→feature
   imports. Finance *reads* the ledger that POS wrote; it does not import POS.
2. **All spine writes go through the domain layer.** No feature mutates Inventory or
   the Ledger (or their DB tables) directly. This is the substantive rule — it is
   what keeps "one source of truth" true. Folder tidiness is the cosmetic win; this
   write-discipline is the architectural one.

> Note the boundary is **directional, not lateral.** The goal is *not* to wall the
> three areas off from a shared core — they are *supposed* to share Inventory and the
> Ledger. Enforcing "three isolated silos" would force spine logic to be duplicated
> or smuggled through back channels, which is worse than no boundary.

### Shape (illustrative, not a spec)

```
lib/
  domain/            # first-class core — the two spines + their primitives
    inventory/       # stock in/out, current stock, valuation
    ledger/          # money in/out, cash position
    money/           # USD / LBP normalization
    products/        # menu catalog (produced / assembled / resale)
    customers/
  features/
    pos/             # sale capture — imports domain only
    production/      # bakes, bake-list
    finance/         # expenses, P&L, payroll views
app/
  (pos)/ (production)/ (finance)/ (catalog)/   # route groups — UI grouping, no URL change
```

This is a shift from today's *package-by-layer* (`lib/services`, `lib/queries`,
`lib/validators`) to *package-by-domain* (a domain's service/query/validator sit
together). That shift is what delivers navigation — everything about "pos" is in one
place — and makes the boundary rule natural, because the boundary *is* the folder.

### Enforcement

`eslint-plugin-boundaries` (or `import/no-restricted-paths`) encodes both rules as
lint errors:
- a file in `features/*` may not import another `features/*`;
- only `domain/*` may import the spine's DB-access layer.

A violating import fails at commit time. That is the entire enforcement mechanism —
a config file, no build graph, no package boundary.

## Rejected alternatives

- **Git submodules** — separate repos linked in. Rejected: independent version
  pinning, nested clones, cross-repo PRs, and CI ceremony, for a two-person team
  with one deployable and one DB. Pure cost, no current benefit.
- **Monorepo packages / workspaces** (pnpm/Turborepo) — rejected *for now*. The
  right eventual tool **only** when a second consumer appears (see triggers).
- **`POS | Production | Finance | Shared` peer split** — rejected as drawing the
  boundary across the spines (see Context).

## Timing

- **Now (cheap, high leverage):** adopt the convention, record it (this doc +
  `CLAUDE.md`), and land the ESLint guardrail so Phase A is built *into* clean
  boundaries from its first commit. Optionally stub empty `lib/domain/{inventory,
  ledger}/` so Phase A has an obvious home.
- **Defer / never:** a big upfront migration of existing bread-tracker code. Bakers,
  the per-loaf `ordered→kneaded→baked` lifecycle, and subscriptions are being
  *retired* — do not move dying code into the pretty new structure. Migrate only what
  survives, as Phase A touches it.

## Revisit triggers

Reopen the packages/submodules question **only** when there is a concrete **second
deployable** that must reuse the domain logic — e.g. a customer-facing ordering PWA,
a kitchen-display screen, or a background worker. At that point extract the domain
core into a shared workspace package. Do not pre-build for it.

## Consequences

- New work is package-by-domain; the domain core is first-class, not "shared".
- The ESLint boundary rule is a required guardrail, added before/with Phase A.
- Existing layer-first code (`lib/services`, etc.) coexists during transition and is
  migrated opportunistically, not in a big bang.

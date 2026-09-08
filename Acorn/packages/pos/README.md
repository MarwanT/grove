# @acorn/pos

Acorn POS as a module: table tabs, quick counter sales, split payments, a sales ledger,
day-close drawer reconciliation, the menu catalog, USD + LBP money — offline-first, with
every money invariant carried in the package rather than in the host.

- `docs/contract.md` — what the package exports, what a host provides, the rules.
- `docs/core-api.md` — the logic surface for a host with its own UI.
- `docs/invariants.md` — the rules that keep the money paths safe; read before touching
  `src/core/offline`, `src/core/flows` or the SQL.
- `docs/mount-manifest.md` — the route manifest and the `acorn-pos` CLI.
- `docs/migrations.md` — the SQL baseline, the business day, the proofs.

## Layout

```
src/core      domain, offline engine, flows, the client API facade   (no react, no next)
src/server    config singleton, Supabase clients, session, authedRoute, guards
src/api       route handlers, one module per route
src/react     'use client' components, hooks, providers
src/pages     server components for the screens
src/middleware.ts  src/manifest.ts  src/testing/  src/styles.css
supabase/migrations   the three baseline files + CHECKSUMS
supabase/proofs       SQL assertions run by scripts/db-proofs.sh (Docker)
assets/sw.js          the service-worker template
templates/            what a new host starts from (npx acorn-pos render)
bin/acorn-pos.mjs     mount | sync | render
```

## Checks

```
npm run typecheck   npm test   npm run lint        # from Acorn/packages/pos, or the Grove root
scripts/db-proofs.sh                                 # before any commit that touches SQL
```

The first host is `DoubleJ/`; Mallool (the source of the POS) re-integrates last.

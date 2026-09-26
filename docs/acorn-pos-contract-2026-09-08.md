# Acorn POS — the contract as landed (2026-09-08)

Stage 1 of `acorn-pos-extraction-plan-2026-09-08.md` produced `@acorn/pos` at
`Acorn/packages/pos` and the DoubleJ host at `DoubleJ/`. The contract the plan designed
(§3.4, §4) now lives with the package, where the code that enforces it lives:

| Document | Holds |
|---|---|
| `Acorn/packages/pos/docs/contract.md` | layers and subpath exports, integration levels L1–L4, what a host provides, what the module owns, the rules |
| `Acorn/packages/pos/docs/core-api.md` | the L3/L4 surface |
| `Acorn/packages/pos/docs/invariants.md` | the money-path invariants (Mallool's, re-rooted) plus the channel and business-date rules |
| `Acorn/packages/pos/docs/mount-manifest.md` | the route manifest, the `acorn-pos` CLI, the host contract test |
| `Acorn/packages/pos/docs/migrations.md` | the SQL baseline, the business-day model, the 14 proofs and the by-hand race |
| `Acorn/packages/pos/docs/releasing.md` | the version and level rule, the merge gate for two hosts, the release and candidate flow (Stage 3) |

Decisions that landed during Stage 1 (superseding the plan's sketches where they differ):

- **Packaging**: npm workspaces at the Grove root; DoubleJ depends on `@acorn/pos: "*"`;
  `transpilePackages` + `outputFileTracingRoot` in the host; the root `overrides` pin
  Next/React to one copy. Mallool will depend the same way at Stage 3 (a path or git
  dependency from its own repo is the open question there).
- **Git topology**: one repository at the Grove root, `development` as the integration
  branch, `--no-ff` merges, `feature/*` branches.
- **Module boundary**: POS + tabs + ledger + money + products + menu sections — the
  tables and functions the POS cannot run without. Bakery cost, inventory and orders
  stay in Mallool behind the `CostPort` / `StockPort` / `channel = 'external'` seams.
- **The business day**: a mode switch (`calendar` for Mallool, `explicit` for DoubleJ),
  stamped columns, an open-day state, one stamp trigger, the settings-row lock, a 12-hour
  cashier re-count window. The rule's exact order (open day first, then only closes of
  days with activity) came from the proofs.
- **The gate**: the attempt gate lives inside `core/client/api.ts`; `api.census.test.ts`
  is the census.
- **Proofs**: plain Docker on the Supabase Postgres 17 image, not the CLI's local stack.
- **Currency**: DoubleJ runs USD + LBP; a host without `currencies.secondary` gets no LBP
  fields anywhere.

Still open for Stage 2: the DoubleJ Supabase projects and env values, the domain
(`doublej.techycorn.com`), brand assets and menu data, the owner's smoke test.

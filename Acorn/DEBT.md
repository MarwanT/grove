# Debt

One line per item, plus why. Not fixed inline — we decide together what moves into a pass.

- `tabs` / `tab_items` are still read through `as any` casts in several services and pages (core/tabs/service.ts, pages/pos.tsx, pages/tab-detail.tsx, api/tabs/sync.ts) although `core/types.ts` now types them — inherited from Mallool; typing the calls is mechanical but touches every embed select.
- `api/products/*.ts` doc comments still describe Mallool's `create_product` RPC and bill-of-materials replace; the handlers no longer do that — comments only.
- `deleteProduct` maps the FK refusal to "archive instead"; the wording still mentions stock movements (a Mallool concept) — copy only.
- `close_day` on an already-closed date surfaces Postgres's `duplicate key` message (500 in TS); a friendlier 409 ("already closed — re-count instead") belongs in the ledger service's error mapping.
- `pages/overview.tsx` sums `listPosSales` for revenue and tips; it shows no COGS or margin (the stats page does). Fine for a landing; noted so nobody expects it to match `salesRevenueAndCogs` to the cent on a day with an `external` sale.
- The `acorn-pos render` and `sync` commands read `brand.*`, `paths.home`, `timeZone` and `mode` textually (regex) from `lib/acorn-pos.ts`; the vitest assertions import the real config. A host that builds its config dynamically must pass the flags.
- The service-worker template renders two placeholders (cache name, shell path); the precached shell list is fixed in the template. A host wanting extra precached routes edits nothing today — it needs a third placeholder.
- `amend_sale_date` files the moved sale on the local calendar date of the chosen instant, not through `acorn_pos_business_date` — by design (the editor picks a day), recorded so the explicit-mode edge (moving a sale to 00:30 of a day whose previous day is still open) is a known choice.
- `SaleDateEditor` caps `max` at the calendar today; under explicit days a sale on the still-open previous day can be moved to "today" (a later calendar date than its business date) — allowed, stale-flags nothing on today (no close yet).
- DoubleJ's `scripts/*` carry `TODO_PROD_REF` / `TODO_DEV_REF` until Stage 2 re-renders them with the project refs; they refuse to run until then.
- The Stage 1 plan counted 21 baseline functions; there are 22 (the two pure helpers live in file 1). Proof 01 pins 22.
- `next build` type-checks `src/testing/*` through the host's tsconfig; it is plain Node code, but if a future check needs a Node-only API not in the host's `lib`, the host's build will see it.
- `checkoutTab` / `payTabItems` / the sync route map every unrecognised Postgres error to 500, so a deterministic refusal (a `23503` when an offline tab references a product deleted server-side) becomes an eternal retry; `recordSale` has the full code-keyed partition. Byte-identical to Mallool; inherited (review round 1).
- The middleware and `requireSession` fail open during a Supabase auth outage so an offline till is not bounced to `/login`; pages re-check nothing. Deliberate and inherited (review round 1).
- `api/tabs/checkout.ts` and `api/tabs/by-id.ts` omit `{ invalidId }` while their siblings have it — as Mallool (review round 1).
- `columnCostPort` fetches the whole products table on every sale with no limit; fine at a restaurant's catalogue size, noted for a host with thousands of SKUs (review round 1).
- Explicit mode: backdating a checkout forward to the calendar "today" while yesterday is still open still files the sale on the open day, despite the "Backdating to …" label; neighbour of the SaleDateEditor line above (review round 1).
- The re-count form stays open after a successful save (the page re-renders with the new figures behind it); closing it on success would read better. Same as Mallool (smoke test 2026-09-14).
- Mallool's two day-close forms carry the rate input's `min="1" step="100"`, so every real rate fails native validation there too and the form never submits (fixed here in round-2 smoke; Mallool is read-only from Grove — fix at Stage 3, or sooner in Mallool itself).
- Mallool never rendered an owner "Mark reviewed" control although its RBAC doc names the review; the module now does. Stage 3 inherits the button.
- `list_pos_sales` defaults to 2,000 rows; the four-week history would silently drop its oldest days in a very busy month (review round 3). Pre-existing from Mallool.

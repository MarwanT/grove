# Order reservations & soft-claim fulfillment — design (2026-07-21)

## Goal

Two connected wants, from the planning-a-bake conversation:

1. **See the open orders while planning a bake** — grouped by product — and **tap
   them into the plan** (with the quantity still hand-adjustable), so a bake is
   built against real demand.
2. Treat orders as a **soft reservation** on the shared finished-goods pool:
   order customers are **served first**, but it stays flexible (a walk-in can buy
   a reserved loaf); when an order can't be fulfilled because its loaf went
   elsewhere or the customer no-showed, **mark it "missing"** — an outcome
   distinct from "cancelled."

This is designed as **two phases** (below) but both are specified here first, per
the "design both together before building" decision.

## The model: soft reservation over one shared pool

Loaves are **not** physically allocated to customers — the pool stays fungible.
A "reservation" is a **soft claim + priority + accountability**, computed from open
order lines. No hard locking; overselling a reservation is allowed and expected.

Per produced product, at any moment:

| Term | Meaning |
|---|---|
| **on hand** | finished-goods pool (`product_stock.on_hand`, already derived) |
| **open** (per order line) | `max(qty − fulfilled_qty − missing_qty, 0)` — still owed to this order |
| **reserved** | Σ `open` across all non-cancelled orders for this product |
| **free** | `on_hand − reserved` — sellable to a walk-in without shorting an order (may go **negative** = reservations already oversold) |

"Served first" is realised as **visibility + a soft warning**, not an allocation
algorithm: a handover already draws the order's own lines from the pool; the only
new enforcement is a **non-blocking warning at POS** when a walk-in sale would push
`free` negative.

## Data model

### Phase 1 — no schema change

`reserved` / `free` / coverage are **computed reads** over `order_items` +
`product_stock`, exactly like `reconcileDemand` does today (a domain→domain read,
allowed by the boundary rule). Nothing is stored.

### Phase 2 — one column

```sql
alter table order_items
  add column missing_qty numeric not null default 0 check (missing_qty >= 0);
-- invariant enforced in the service: fulfilled_qty + missing_qty <= qty
```

- `open = max(qty − fulfilled_qty − missing_qty, 0)`.
- Marking N of a line missing is `missing_qty += N` (capped at the remaining open).
- `missing` never writes a stock movement — the loaf was already sold (to the
  walk-in, recorded at POS) or never made; marking missing only **releases the
  order's claim** so it stops showing as open demand.
- Optional (decide later): a `missing_at timestamptz` and/or short `note` if we
  want a timestamp/reason on the shortfall. Default: skip, keep it to the qty.

`demandByProduct` and `reconcileDemand` change their per-line open from
`qty − fulfilled_qty` to `qty − fulfilled_qty − missing_qty`, so a missing order
drops out of "to bake" the same way a cancelled one does.

## Order lifecycle with "missing"

Computed display status (**decided: computed**, no new stored order status):

- `cancelled_at` set → **Cancelled** (demand withdrawn).
- every line fully fulfilled (`delivered_at` set) → **Delivered**.
- not delivered, some line has `missing_qty > 0` → **Unfulfilled** (obvious badge
  in the list; the detail view shows *which* line(s) and how many are missing).
- otherwise → **Open**.

An order is "resolved" (out of the open board) when, for every line,
`fulfilled_qty + missing_qty = qty`, or it's delivered/cancelled.

## UX changes

### A. Plan a bake — `/production/new` (Phase 1)

Add a **"What's needed"** panel above the "What are you baking?" editor:

- A **flat list grouped by product**. Each product shows its reconciled **to-bake**
  and, beneath it, the orders behind it: `customer · qty · needed-by`.
- **Tap-to-add (both targets, decided):** tapping a **product** row seeds/increments
  a plan line with the reconciled to-bake; tapping an individual **order** row adds
  just that order's qty. Either way the qty stays editable in the line editor.
- This supersedes today's `?prefill=` deep-link (kept working, or folded into
  this). All open demand is shown (no date scoping), per the decision.

### B. Orders / demand — `/demand` (list Phase 1, mark-missing Phase 2)

- **List:** each order gets a coverage hint and, in Phase 2, an **"Unfulfilled"**
  badge when any line has `missing_qty > 0`. This is the "separate place to see
  orders" that already exists — enriched.
- **Detail (`/demand/[id]`):** per-line show open vs reserved/available; a
  **"Mark missing"** action per line (defaulting to that line's remaining open
  qty), and the order rollup badge derives from the lines. A one-tap **"mark whole
  order unfulfilled"** (decided) fills every remaining-open line's missing at once.

### C. Stock — `/stock` (Phase 1)

Add **reserved** and **free** columns next to on-hand, so the pool page shows how
much of the stock is already claimed.

### D. POS — walk-in oversell warning (Phase 2)

When a walk-in sale (no `order_id`) of product X would drive `free` negative, show
a **non-blocking** confirm: *"This dips into N reserved for orders — sell anyway?"*
The sale still proceeds (soft reservation); `record_sale` is unchanged.

## Domain / service changes

- **New read** `openOrderLinesByProduct(sb)` (orders domain): open lines grouped by
  product, each with customer + needed-by — feeds the plan panel and `/demand`.
- **Coverage read** `reservedByProduct` / extend `reconcileDemand` with
  `reserved` + `free` (reconcile already joins orders + inventory + production).
- `demandByProduct` / `reconcileDemand`: subtract `missing_qty` from open.
- **Phase 2** `markItemsMissing(orderId, [{lineId, qty}])` service + a
  `PATCH /api/demand/[id]` field (or a dedicated route) → sets `missing_qty` with
  the `fulfilled + missing <= qty` guard; a small RPC keeps it atomic per order.
- POS reads `reserved` + `on_hand` for the client-side warning; **no** server rule
  change — overselling a reservation stays allowed by design.

All consistent with the package-by-domain ADR: reservation/coverage is a
domain→domain read; the missing write goes through the orders domain service; the
POS warning is a feature-layer concern reading domain data.

## Phasing

- **Phase 1 — visibility + tap-to-add (no schema):** the plan-screen "what's
  needed" panel with tap-to-add, and reserved/free surfaced on `/demand`,
  `/stock`, and the plan screen. Delivers "see orders, bake accordingly"
  immediately. One vertical slice.
- **Phase 2 — reservation accountability (schema + POS):** `order_items.missing_qty`
  migration, the "mark missing" flow + "Unfulfilled" order status, and the POS
  oversell warning. One or two slices (orders, then POS).

Recommend shipping Phase 1 before the acceptance bake (it's read-only and helps
*verify* the new world), then Phase 2 after.

## Decisions (locked 2026-07-23)

1. **Order status:** **computed** from line `missing_qty` — no stored `orders`
   status column.
2. **Mark-missing:** per-line primitive **plus** a one-tap "mark whole order
   unfulfilled" convenience.
3. **`free` display:** plain **red negative number** for oversold (revisit live).
4. **Tap-to-add:** **both** — tap a product row (reconciled to-bake) or an
   individual order row (that order's qty); qty editable after.
5. **Shortfall detail:** **quantity only** (`missing_qty`); no `missing_at`/reason
   until/unless missed-order reporting is wanted.
6. **No un-mark** (2026-07-24): marking missing has no undo; a mistake is recoverable
   by re-editing before anything is fulfilled/missing.
7. **Edit locks on missing** (2026-07-24): `replace_order_items` now refuses when any
   line has `fulfilled_qty > 0` OR `missing_qty > 0`, so missing is a firm record an
   edit can't silently wipe. Backed by a DB CHECK `fulfilled_qty + missing_qty <= qty`,
   and the handover now hands over only the true open amount (`qty − fulfilled − missing`).

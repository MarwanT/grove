# Assessment — Mallool as a café + bakery (POS, production, finances)

> **Status:** big-plan of record. This supersedes the Phase 2 / Phase 3 framing
> in `assessment-2026-05-03.md` (which assumed a made-to-order artisan-bread
> tracker and a future *public ordering* direction). That earlier doc is kept
> for history, not deleted. Where the two disagree, this one wins.

Mallool is no longer "two people baking sometimes." It is now an operating
**forest café + bakery** open **Friday–Saturday–Sunday**, with a real menu, a
paid worker, and three owners. The software has to grow from a bread-production
tracker into three things at once: a **POS**, a **production planner**, and a
**financial source of truth**. This document sets the backbone and the build
order; each phase gets its own smaller plan later.

---

## 1. What changed since the last assessment

- **Operating for real**, Fri/Sat/Sun ("resto days"). Baking is ad hoc — mostly
  Saturday, sometimes Monday.
- **A menu exists** (`Mallool_Menu.pdf`): kitchen items, beverages, and loaves.
- **Labor changed shape.** One paid worker on a **day rate** (half or full day).
  Marwan + Khalil work too; a third owner, **Wissam**, owns the land and helps.
- **Attribution is dead.** Who took the order, who kneaded, who baked — all
  irrelevant now. Everything is "under Mallool."
- **Customers still order**, but retail walk-in is now a major channel (see §4).
- **Three owners** with **different equity shares**: Marwan, Khalil, Wissam.
  Owners are currently *not* drawing wages — money stays in the business — but
  we want to record what Mallool *owes* them.

## 2. The product reality — three classes, not one

The menu is three different businesses under one apron. The current app models
**only the first**.

| Class | Menu examples | How it's costed / produced | In app today? |
|---|---|---|---|
| **Produced** | Loaves, baguette, babka, focaccia | In-house from a flour **recipe** (grams → cost) | ✅ yes |
| **Assembled** | Sandwiches, pizzas, platters | In-house bread/dough **+** bought ingredients **+** prep labor (a bill-of-materials) | ❌ no |
| **Resale** | Beer, wine, kombucha, water; also near-zero-cost made drinks (lemonade, coffee, tea) | Buy-price → sell-price margin | ❌ no |

Implication: "menu item" must become a first-class concept with a **cost basis
that differs by class** — recipe (produced), BOM (assembled), or buy-price
(resale). Do **not** assume every sellable thing is a flour recipe.

## 3. Architectural thesis — two spines

The failure mode here is building POS + scheduling + accounting as three shallow,
disconnected apps that never reconcile. Avoid it with one idea:

> **There are only two shared spines: Inventory (physical goods in/out) and the
> Ledger (money in/out). Every other module reads and writes those two.**

- **POS** → money **in** + inventory **out**
- **Receipts** (already built) → money **out** + inventory **in**
- **Production** → inventory **transformed** (flour → loaf)
- **Payroll** → money **out**, or a **liability** when unpaid
- **Owner draws / profit** → money **out** against **equity**

If Inventory and the Ledger are modeled coherently and everything ties back to
them, "source of truth" is achievable. If not, you get dashboards that disagree.
**This is the non-negotiable.**

## 4. The operational model (orders + walk-ins + baking)

### 4.1 Orders are *demand on a shared loaf pool* — not loaf lifecycles

The defining story: loaves were baked **for orders**, walk-ins bought them off
the shelf, the orders went **unfulfilled**, and the missing items were re-baked
the next day. So:

- An **order** is a *promise* ("3 olive loaves for Rana") with a status:
  **open → fulfilled**.
- **Baked loaves** are a *fungible pool of stock*; they don't belong to an order
  until handed over.
- **Both** a walk-in sale and an order handover draw from that same pool.
- If walk-ins drain the pool, the open orders remain → that is the **bake list**.

The per-loaf `ordered → kneaded → baked` state machine is **retired**. Orders
track *promised vs baked vs gap*, nothing more. The system must **not** hard-
reserve stock — sell freely, and just surface outstanding promises. That is the
"flexibility" the operation needs.

### 4.2 Production is batch supply into inventory
"Baked 12 olive loaves on Saturday" adds 12 to the olive-loaf stock and consumes
ingredients from inventory. No per-loaf rows, no baker attribution.

### 4.3 POS is walk-in consumption
A sale is a completed retail transaction — `sold, $11, cash, Saturday` — with its
own tables (`sales`, `sale_lines`), **separate** from `orders`/`breads`. Selling a
loaf decrements the **same** pool an order draws from (SKU unification, §11).

### 4.4 Reconciliation is the point
`promised (orders) − baked (production) − sold (POS + handovers)` → what's left to
bake and what's in stock. That reconciliation *is* the bake list **and** the
inventory count.

### 4.5 Packages / comps decouple *price charged* from *items served*
A school-group booking (12 kids × $15 = **$180**; each kid = ½ pizza + free
lemonade; each of 4 monitors = 1 pizza → **10 pizzas + 12 lemonades served**)
proves that **the amount charged and the items served are independent facts.**
Record it as **one sale** with a **package total ($180 → ledger revenue)** and
**line items for what left the kitchen (comped at $0 → inventory + COGS)**. If only
"$180 in" is recorded, inventory won't drop and the event's true margin (revenue −
food − labor) is unknowable. Therefore the POS `sales` model must carry a
**header total / discount independent of the sum of its lines**, and lines must be
able to be **$0 while still consuming stock.** The same mechanism serves ordinary
discounts and comps. (A dedicated per-head "events/catering" module is **not**
needed yet — a package sale with comped lines covers it.)

## 5. The finance model — three registers + stakeholder payables

Keep these rigidly separate; conflating them is the classic small-business error.

1. **Operating P&L** — did the business make money? `revenue − COGS − expenses −
   labor (valued at a fair rate, even if unpaid)`.
2. **Labor liabilities** — what Mallool owes people for days worked, minus what's
   been paid. Paying an owner a small wage is an **operating expense**; leaving it
   unpaid to conserve cash makes it a **payable**. Not equity.
3. **Owner equity / profit shares** — the Marwan/Khalil/Wissam cap table and
   distribution of *retained profit*. Never an expense.

Plus **stakeholder payables** — e.g. **rent**. Land is free today, but the goal is
to become profitable enough to pay it. Model rent as a first-class expense
category, currently $0, with the *option* to accrue a notional rent to Wissam
(same machinery as unpaid owner wages) so "can we afford rent yet?" is answerable.

### The three-hats acid test (Wissam)
Wissam is **one person appearing as three independent rows**:

| Hat | Register | Nature |
|---|---|---|
| Worker (minor role) | Labor liabilities | payable for days worked |
| Owner | Equity / cap table | profit share |
| Landowner | Stakeholder payables | rent (currently $0, accrual optional) |

Same name, three ledgers, **never netted against each other.** Any finance design
that can't represent this cleanly is wrong.

## 6. Costing — rough first, precise later

Full per-item food cost (every topping priced from receipts, bread as a
sub-recipe) is the "correct" answer and exactly where projects like this die.
Start with **menu price + a rough cost** (manual or category %) for fast margin
visibility. Reuse the existing ingredient `$/g` from receipts for the bread
portion. Add precise BOM costing later, **only** for high-volume / high-cost items.

## 7. Keep / adapt / retire

| Keep & extend | Adapt | Retire |
|---|---|---|
| ingredients, receipts, stores, inventory | recipes → cost basis for *produced* menu items | `bakers` pay-per-loaf |
| bakes (simplified: "baked N of X") | `bread_type_defaults` → fold into a unified **Menu/Products** catalog | `bread_workers`, per-loaf worker cost |
| USD/LBP currency logic | customers/orders → survive as **demand**, stripped of labor + per-loaf stages | `orders.taken_by`, who-baked/kneaded |
| stats (rebuilt on **sales**, not loaves) | wholesale customers → keep *if* still active (§11) | per-loaf `ordered→kneaded→baked` lifecycle; likely `subscriptions` |

Retire dead features **in the same phase** their replacement lands — don't leave
them rotting.

## 8. Build vs buy the POS — decision: **build**

An off-the-shelf POS (Loyverse/Square) gives a fast, offline checkout today with
zero dev. But it is a **walled island**: its own menu, its own inventory, its own
sales DB. It cannot know your **orders**, your **shared loaf pool** (the walk-in-
ate-the-order-stock flow), your **USD/LBP**, or your **costs** — so you'd run two
systems and reconcile by hand, defeating "one source of truth."

Because orders and walk-in sales share one physical stock, **we build.** The price
of that decision is offline-first (§9), which we de-risk before betting on it.

## 9. The offline-first risk — biggest technical unknown

Offline-first is a firm requirement ("a must for fast processes"), and it is an
**architecture-wide decision, not a POS toggle.**

- 🔴 **It clashes with the current design.** Today every page is server-rendered,
  asking Supabase per request — the opposite of offline. The POS must keep a
  **local copy on the device** (menu, stock, open orders), ring up sales with no
  network, and **sync** on reconnect.
- 🟢 **Single device simplifies this a lot.** One seller / one device (resolved,
  §11) means no concurrent writers — offline collapses from "distributed sync +
  conflict resolution" to a **local append-only queue that replays on reconnect.**
  That materially lowers the Phase 0 risk and widens the tooling options.
- **Sizing the sync — resolved by Phase 0 (2026-07-15).** For the *single-writer*
  case a heavy sync engine (PowerSync / ElectricSQL / RxDB) is **not** needed — a
  hand-rolled append-only **outbox** (client-UUID upsert, replay on reconnect)
  passed every pass/fail criterion. A **second concurrent till** is the boundary
  that would force a real sync engine; revisit only then.
- **It reshapes the foundation**, not just the POS — the counter surfaces trend
  local-first, a different pattern than the current server-query one.
- ✅ **Phase 0 spike — DONE, PASSED (2026-07-15).** A throwaway `/spike/pos`
  proved offline sale-capture → IndexedDB outbox → idempotent replay on the real
  setup: 5 sales rung up offline persist and sync with no dup/loss, survive a
  mid-offline crash, the menu reads offline, and a lost-ack re-drain creates zero
  duplicates. Green light for a fully-custom POS; the Loyverse hybrid is **not**
  needed. (Spike code lives under `MalloolApp/{app,lib}/spike/` + `public/spike/`
  and a throwaway `spike_sales` table — all disposable; Phase A supersedes it.)

## 10. Roadmap (build order = daily cash frequency, not what's fun)

- ✅ **Phase 0 — Offline spike (DONE 2026-07-15).** Proved local-first sale
  capture + idempotent replay with a hand-rolled outbox — no sync engine. Gate
  cleared → build the custom POS. Phase A adopts a **Dexie** outbox + **Serwist**
  service worker (the spike used `idb` + a hand-rolled SW to stay minimal).
- **Phase A — Menu + POS + orders-as-demand.** Unified product catalog; fast sale
  capture (payment method + currency); orders reduced to demand on the shared loaf
  pool; the bake-list / stock reconciliation. *You finally record daily revenue.*
- **Phase B — Ledger spine + expenses.** Extend receipts to all purchases (cheese,
  beverages-for-resale); add "other expenses" (rent, utilities, gas); cash in/out +
  cash position + a rough P&L. *You can see if you're making money.*
- **Phase C — Labor / payroll liabilities.** Workers incl. owner-workers; workdays
  (half/full × rate) → accrued wages; record payments; the three-hats model.
  *You know what you owe, and to whom.*
- **Phase D — Costing + production depth.** BOM/recipe margins per item; lightweight
  production scheduling tied to inventory.
- **Phase E — Equity / profit distribution.** Cap table + shares. Last; possibly a
  spreadsheet for a long time.

Decommission dead features as each phase passes through them (§7).

## 11. Open questions — still to decide

1. ✅ **Offline scope — RESOLVED.** One device, one seller at a time. No concurrent
   writers → offline is a local append-only queue that replays on reconnect (no
   multi-device conflict resolution). See §9.
2. ✅ **Counter currency — RESOLVED.** **Cash only** (no cards/OMT). Accept **USD or
   LBP**; an LBP sale stores the day's rate and normalizes to USD for the ledger
   (reuse the receipts currency logic).
3. ✅ **SKU unification — RESOLVED.** One shared item/stock — a POS loaf and an
   ordered loaf decrement the same pool.
4. 🟡 **Package/comp reporting.** Keep the package price as a lump on the sale
   (recommended), or allocate it across the comped lines for revenue-by-category?
   Lump now; allocate later only if you need category-level revenue splits.
5. 🟡 **Wholesale.** Are you still selling loaves wholesale to a shop (the existing
   `wholesale` customer kind), or is that dormant? Decides how much of the
   customer/pricing model survives.
6. 🟡 **Subscriptions.** Any weekly-standing-order customers left, or fully dead?
7. 🟡 **Equity shares.** Are the Marwan/Khalil/Wissam percentages defined yet?
   (Needed for Phase E; capture them even if distribution waits.)
8. 🟢 **Notional rent.** Accrue rent-owed-to-Wissam from now, or leave at $0 until
   you actually start paying?
9. 🟢 **Receipt/printing/hardware** at the counter — needed, or phone screen only?

## 12. Recommended next step

The three questions that blocked Phase 0/A are resolved (§11 #1–3). Next: **scope
Phase 0 — the offline spike** as its own small plan (prove local-queue sale capture
+ replay on the single device), then Phase A. Remaining open items (§11 #4–9) don't
block the start and can be answered as we reach them.

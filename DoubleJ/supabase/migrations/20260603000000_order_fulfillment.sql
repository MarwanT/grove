-- ── Order-level fulfillment columns + backfill (P2.11 Phase 1) ──────────────
--
-- The bakery delivers an *order* and a customer pays for an *order* —
-- not for individual loaves. Move delivery and payment to the order
-- table; leave the item-level concepts in place for now so nothing
-- breaks during the transition. Phases 2–6 will rewire callers and
-- eventually drop the legacy columns.
--
-- Also add breads.cancelled_at (used in Phase 4) so item rows don't
-- need a second schema migration when cancellation ships.

alter table orders add column if not exists delivered_at timestamptz;
alter table orders add column if not exists paid         boolean not null default false;
alter table orders add column if not exists paid_at      timestamptz;
alter table orders add column if not exists cancelled_at timestamptz;

alter table breads add column if not exists cancelled_at timestamptz;

-- ── Backfill ────────────────────────────────────────────────────────────────
-- `delivered_at`: set to the last delivery time among the order's items,
-- but only when *every* item in the order has state = 'delivered'. A
-- partial-delivery order leaves the column null so it's still surfaced
-- as outstanding work.
update orders o
   set delivered_at = sub.last_delivery
  from (
    select order_id, max(delivered_at) as last_delivery
      from breads
     group by order_id
    having every(state = 'delivered')
  ) sub
 where o.id = sub.order_id
   and o.delivered_at is null;

-- `paid` / `paid_at`: only when every item in the order is marked paid.
-- Approximates paid_at with the latest delivery time (the closest signal
-- we have to a payment moment in the legacy model).
update orders o
   set paid    = true,
       paid_at = coalesce(o.paid_at, sub.last_paid_moment)
  from (
    select order_id, max(delivered_at) as last_paid_moment
      from breads
     group by order_id
    having every(paid)
  ) sub
 where o.id = sub.order_id
   and o.paid = false;

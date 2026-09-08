-- ── Atomic order-cascade uncancel ───────────────────────────────────────────
--
-- When an order's cancelled_at clears, every bread the cascade previously
-- touched (cancelled_at == the order's prior cancelled_at) must be
-- restored to its production state derived from filled *_at timestamps.
--
-- The TS route used to do this with one UPDATE per row, opening a small
-- window where the order could end up uncancelled while some items
-- stayed cancelled if the loop failed midway. This function does the
-- same restore in a single SQL statement so it's atomic + one round-trip.
--
-- Idempotent via create or replace.

create or replace function uncancel_order_breads(
  p_order_id            uuid,
  p_prior_cancelled_at  timestamptz
) returns void
language sql
as $$
  update breads set
    cancelled_at = null,
    state = case
      when baked_at   is not null then 'baked'
      when kneaded_at is not null then 'kneaded'
      else 'ordered'
    end
  where order_id    = p_order_id
    and cancelled_at = p_prior_cancelled_at;
$$;

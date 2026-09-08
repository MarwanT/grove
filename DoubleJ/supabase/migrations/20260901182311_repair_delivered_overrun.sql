-- One-time repair for rows the pre-trigger pay_tab_items over-drew.
--
-- 20260825120000 added delivered_qty and 20260829120000 added the BEFORE trigger that
-- clamps it to qty — but rows written between the two (and by the pre-fix pay path, which
-- subtracted paid quantities from qty without touching delivered_qty) can still hold
-- delivered_qty > qty. The trigger only fires on future writes; this settles the past.
-- Idempotent and a no-op wherever the invariant already holds. Prod applies the whole
-- migration chain in order with no app writes in between, so there this is a pure no-op.
update tab_items set delivered_qty = least(delivered_qty, qty) where delivered_qty > qty;

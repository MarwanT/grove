-- Retire the Phase-0 offline-POS spike. Its hypothesis (durable on-device
-- outbox + idempotent replay) is now productionized: the real POS enqueues
-- sales to IndexedDB and replays them through /api/sales → record_sale. The
-- flat spike sink is no longer written or read by anything.
--
-- Dropping the table cascades its RLS policy. The original
-- 20260715000000_spike_sales_throwaway.sql stays as applied history.
drop table if exists spike_sales;

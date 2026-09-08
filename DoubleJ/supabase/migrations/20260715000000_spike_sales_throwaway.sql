-- ── THROWAWAY: Phase-0 offline-POS spike ─────────────────────────────────────
-- A minimal sales sink to de-risk offline-first sale capture on the single POS
-- device. This is NOT the real sales model — Phase A replaces it. Safe to drop
-- wholesale (`drop table spike_sales;`) once the spike has served its purpose.
--
--   * `id` is CLIENT-generated (crypto.randomUUID) with NO default, so replaying
--     the offline outbox is idempotent: upsert(on_conflict = id) can't double-post
--     a sale even if the server committed and the ack was lost on the way back.
--   * Currency mirrors the receipts precedent: an LBP sale stores the day's rate
--     and `total_usd` is the normalized figure the ledger will ultimately care
--     about (see 20260712000000_receipts_and_stores.sql).
--   * Same `authenticated` RLS as every real table. The public /spike/pos page
--     skips only the auth *guard* (so it can boot offline); the browser Supabase
--     client still carries the session cookie, so the sync writes as an
--     authenticated user — the replay path stays faithful to production.

create table spike_sales (
  id                uuid primary key,                  -- client-generated; no default (idempotency key)
  created_at        timestamptz not null default now(),
  client_created_at timestamptz,                       -- when the sale was rung up on-device
  currency          text not null check (currency in ('usd','lbp')),
  usd_lbp_rate      numeric check (usd_lbp_rate > 0),  -- required iff currency = 'lbp'
  total_usd         numeric not null check (total_usd >= 0),
  items             jsonb   not null
);

alter table spike_sales enable row level security;
create policy "authenticated_full_access" on spike_sales
  for all using (auth.role() = 'authenticated')
  with check (auth.role() = 'authenticated');

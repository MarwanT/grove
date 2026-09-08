-- ── Unique batch_no constraint ───────────────────────────────────────────────
--
-- createPurchases reads max(batch_no)+1 then inserts. Without a unique
-- constraint, two concurrent saves can pick the same starting batch and
-- silently produce duplicates — same hazard if anyone re-runs
-- migrate_sheet.py --seed-purchases against a non-empty ledger. Adding the
-- constraint surfaces collisions as a loud 23505 instead of silent
-- duplication; the service can then map them to a 409.

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'purchases_batch_no_key'
  ) then
    alter table purchases add constraint purchases_batch_no_key unique (batch_no);
  end if;
end $$;

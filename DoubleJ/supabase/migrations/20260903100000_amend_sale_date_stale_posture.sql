-- amend_sale_date joins the ONE closed-day posture: warn-don't-block.
--
-- Round 20 M2: this function held the lone hard block among the closed-day money
-- mutations — reopen_tab and amend_sale_tip deliberately pass through and stale-flag
-- the counted close instead — and the block was dishonest twice over: the route
-- swallowed its message into a generic 500, and the remedy it named ("Reopen the
-- close first") does not exist anywhere. Meanwhile mark_day_close_stale's UPDATE arms
-- were written for exactly this mutation ("An UPDATE that moves a sale across
-- midnight invalidates both days"): the ledger move below stales the origin AND
-- destination closes in one statement, and amend_day_close (re-count) is the repair.
--
-- Money-nil residual, documented: a $0 sale (full comp, no tip) has no ledger rows,
-- so its date-move fires no trigger — /stats sale/item counts shift on a closed day
-- unmarked, but day_expected is ledger-derived, so no drawer figure moves.

create or replace function amend_sale_date(p_sale_id uuid, p_occurred_at timestamptz) returns void
language plpgsql as $$
begin
  if p_occurred_at is null then
    raise exception 'A date is required';
  end if;

  perform 1 from sales where id = p_sale_id for update;
  if not found then
    raise exception 'Sale % not found', p_sale_id;
  end if;

  update sales          set occurred_at = p_occurred_at where id      = p_sale_id;
  update ledger_entries set occurred_at = p_occurred_at where sale_id = p_sale_id;
  update tabs           set closed_at   = p_occurred_at where sale_id = p_sale_id;
end $$;

revoke all on function amend_sale_date(uuid, timestamptz) from public, anon, authenticated;
grant execute on function amend_sale_date(uuid, timestamptz) to service_role;

-- Let an owner re-count a day that was already closed.
-- Design: docs/day-close-2026-08-07.md ("one close per date, amendable in place").
--
-- The design said amendable; the implementation only ever allowed setting the review
-- flags. So a miscounted drawer was permanent: `business_date` is unique, so it could
-- not be re-closed, and nothing could change the counted figures. That is the wrong
-- shape for a control whose whole purpose is catching mistakes.
--
-- Amending re-attests the day, so it re-reads expected from the ledger rather than
-- keeping the original snapshot. That is deliberate and is what makes it useful on a
-- STALE close: if a sale changed after the close, re-counting picks up the new truth
-- and clears the staleness flag. (The original snapshot rule still holds for an
-- untouched close — nothing recomputes behind your back; this only happens when an
-- owner explicitly re-counts.)
--
-- A prior review is cleared: a re-count invalidates whatever was signed off before.

create or replace function amend_day_close(
  p_id          uuid,
  p_counted_usd numeric,
  p_counted_lbp numeric,
  p_rate        numeric default null,
  p_note        text    default null,
  p_amended_by  uuid    default null
) returns uuid
language plpgsql as $$
declare
  v_date         date;
  v_expected_usd numeric;
  v_expected_lbp numeric;
  v_var_usd      numeric;
  v_var_lbp      numeric;
  v_var_total    numeric;
begin
  select business_date into v_date from day_closes where id = p_id for update;
  if v_date is null then
    raise exception 'Day close % not found', p_id;
  end if;
  if p_counted_usd is null or p_counted_usd < 0 or p_counted_lbp is null or p_counted_lbp < 0 then
    raise exception 'Counted cash must be zero or more in both currencies';
  end if;

  select e.expected_usd, e.expected_lbp into v_expected_usd, v_expected_lbp
  from day_expected(v_date) e;

  v_var_usd := p_counted_usd - v_expected_usd;
  v_var_lbp := p_counted_lbp - v_expected_lbp;

  if (v_var_lbp <> 0 or p_counted_lbp > 0 or v_expected_lbp > 0)
     and (p_rate is null or p_rate <= 0) then
    raise exception 'A USD/LBP rate is required to amend a day with LBP cash';
  end if;

  v_var_total := v_var_usd + case when p_rate > 0 then v_var_lbp / p_rate else 0 end;

  update day_closes set
    counted_usd  = p_counted_usd,
    counted_lbp  = p_counted_lbp,
    expected_usd = v_expected_usd,
    expected_lbp = v_expected_lbp,
    variance_usd = v_var_usd,
    variance_lbp = v_var_lbp,
    usd_lbp_rate = p_rate,
    note         = nullif(btrim(p_note), ''),
    closed_at    = now(),
    closed_by    = coalesce(p_amended_by, closed_by),
    reviewed_at  = null,          -- a re-count invalidates the previous sign-off
    reviewed_by  = null,
    stale_at     = null           -- expected was just re-read, so it matches again
  where id = p_id;

  -- Replace the posted variance rather than adding a second one, or the ledger's cash
  -- position would drift by the superseded amount. Safe to delete/insert: the staleness
  -- trigger ignores cash_variance, so this cannot mark the close stale again.
  delete from ledger_entries
  where category = 'cash_variance'
    and (occurred_at at time zone 'Asia/Beirut')::date = v_date;

  if v_var_total <> 0 then
    insert into ledger_entries
      (occurred_at, direction, category, amount_usd, note)
    values (
      (v_date + time '23:59')::timestamp at time zone 'Asia/Beirut',
      case when v_var_total > 0 then 'in' else 'out' end,
      'cash_variance',
      abs(v_var_total),
      coalesce(nullif(btrim(p_note), ''), 'Day close variance (amended)')
    );
  end if;

  return p_id;
end $$;

revoke all on function amend_day_close(uuid, numeric, numeric, numeric, text, uuid)
  from public, anon, authenticated;
grant execute on function amend_day_close(uuid, numeric, numeric, numeric, text, uuid)
  to service_role;

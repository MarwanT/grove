-- RBAC step 4 — make close_day's attribution survive a service-role caller.
-- Design: docs/rbac-2026-08-10.md
--
-- close_day recorded `closed_by = auth.uid()`. Step 4 routes API calls through a
-- service-role client, for which auth.uid() is NULL — so every close would silently be
-- attributed to nobody. No error, just a null column nobody notices until they need to
-- know who counted a drawer that came up short.
--
-- The caller now passes the id explicitly. coalesce() keeps the old behaviour for any
-- caller still on a user-cookie client, so this is safe to apply before the app change.

create or replace function close_day(
  p_business_date date,
  p_counted_usd   numeric,
  p_counted_lbp   numeric,
  p_rate          numeric default null,
  p_note          text    default null,
  p_closed_by     uuid    default null
) returns uuid
language plpgsql as $$
declare
  v_expected_usd numeric;
  v_expected_lbp numeric;
  v_var_usd      numeric;
  v_var_lbp      numeric;
  v_var_total    numeric;
  v_open_tabs    int;
  v_id           uuid;
begin
  if p_business_date is null then
    raise exception 'A business date is required';
  end if;
  if p_counted_usd is null or p_counted_usd < 0 or p_counted_lbp is null or p_counted_lbp < 0 then
    raise exception 'Counted cash must be zero or more in both currencies';
  end if;

  -- An open tab is revenue neither collected nor in the drawer, so closing over one
  -- guarantees a phantom variance. Refuse and let the user resolve them first.
  select count(*) into v_open_tabs from tabs where status = 'open';
  if v_open_tabs > 0 then
    raise exception 'Resolve % open tab(s) before closing the day', v_open_tabs;
  end if;

  select e.expected_usd, e.expected_lbp into v_expected_usd, v_expected_lbp
  from day_expected(p_business_date) e;

  v_var_usd := p_counted_usd - v_expected_usd;
  v_var_lbp := p_counted_lbp - v_expected_lbp;

  -- Any LBP in play needs a rate, or the variance cannot be expressed in USD at all.
  if (v_var_lbp <> 0 or p_counted_lbp > 0 or v_expected_lbp > 0)
     and (p_rate is null or p_rate <= 0) then
    raise exception 'A USD/LBP rate is required to close a day with LBP cash';
  end if;

  v_var_total := v_var_usd + case when p_rate > 0 then v_var_lbp / p_rate else 0 end;

  insert into day_closes (
    business_date, counted_usd, counted_lbp,
    expected_usd, expected_lbp, variance_usd, variance_lbp,
    usd_lbp_rate, note, closed_by
  ) values (
    p_business_date, p_counted_usd, p_counted_lbp,
    v_expected_usd, v_expected_lbp, v_var_usd, v_var_lbp,
    p_rate, nullif(btrim(p_note), ''),
    -- Explicit id wins; auth.uid() is the fallback for a user-cookie caller.
    coalesce(p_closed_by, auth.uid())
  ) returning id into v_id;

  -- Post the variance so the ledger's cash position tracks physical reality instead of
  -- idealised takings. Without this the two drift by exactly the accumulated variances.
  if v_var_total <> 0 then
    insert into ledger_entries
      (occurred_at, direction, category, amount_usd, note)
    values (
      (p_business_date + time '23:59')::timestamp at time zone 'Asia/Beirut',
      case when v_var_total > 0 then 'in' else 'out' end,
      'cash_variance',
      abs(v_var_total),
      coalesce(nullif(btrim(p_note), ''), 'Day close variance')
    );
  end if;

  return v_id;
end $$;

-- The 5-argument signature would otherwise linger as a separate overload and be picked
-- by any caller that omits p_closed_by, quietly restoring the null-attribution bug.
drop function if exists close_day(date, numeric, numeric, numeric, text);

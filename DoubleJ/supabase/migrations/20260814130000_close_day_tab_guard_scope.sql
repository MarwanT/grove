-- Scope close_day's open-tab guard to the date being closed.
--
-- The guard counted EVERY open tab, so a tab opened during today's trading blocked
-- closing yesterday — and any forgotten tab blocked every close, for every date,
-- indefinitely. Verified on dev: with one tab opened "now", closing 2019-05-05 was
-- refused.
--
-- The guard is still right in spirit: an open tab is revenue neither collected nor in
-- the drawer, so closing over it produces a phantom variance. But that only applies to
-- tabs belonging to the day being closed. A tab opened after that day cannot have
-- contributed to its drawer.
--
-- Beirut-local, matching day_expected and the rest of the close.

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

  -- Only tabs that could have contributed to THIS day's drawer.
  select count(*) into v_open_tabs
  from tabs
  where status = 'open'
    and (opened_at at time zone 'Asia/Beirut')::date <= p_business_date;
  if v_open_tabs > 0 then
    raise exception 'Resolve % open tab(s) from this day or earlier before closing', v_open_tabs;
  end if;

  select e.expected_usd, e.expected_lbp into v_expected_usd, v_expected_lbp
  from day_expected(p_business_date) e;

  v_var_usd := p_counted_usd - v_expected_usd;
  v_var_lbp := p_counted_lbp - v_expected_lbp;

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
    coalesce(p_closed_by, auth.uid())
  ) returning id into v_id;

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

-- Amend the tip on an already-recorded sale (e.g. a tip forgotten at checkout).
-- Tips are decoupled from revenue — their own `tip` ledger category — so this only
-- rewrites the sale's tip_usd and its single `tip` ledger entry. The sale_revenue
-- entry, sale_lines, and inventory movements are never touched. Idempotent: setting
-- the tip to a value converges regardless of how many times it runs.
create or replace function amend_sale_tip(p_sale_id uuid, p_tip_usd numeric) returns void
language plpgsql as $$
declare
  v_currency text;
  v_rate     numeric;
  v_at       timestamptz;
  v_note     text;
begin
  if p_tip_usd is null or p_tip_usd < 0 then
    raise exception 'Tip must be >= 0';
  end if;

  select currency, usd_lbp_rate, occurred_at, note
    into v_currency, v_rate, v_at, v_note
    from sales where id = p_sale_id for update;
  if not found then
    raise exception 'Sale % not found', p_sale_id;
  end if;

  update sales set tip_usd = p_tip_usd where id = p_sale_id;

  -- Rebuild the single tip ledger entry from scratch (revenue untouched).
  delete from ledger_entries where sale_id = p_sale_id and category = 'tip';
  if p_tip_usd > 0 then
    insert into ledger_entries
      (occurred_at, direction, category, amount_usd, currency, amount_original, usd_lbp_rate, sale_id, note)
    values (
      v_at, 'in', 'tip', p_tip_usd, v_currency,
      case when v_currency = 'lbp' and v_rate is not null then p_tip_usd * v_rate else null end,
      v_rate, p_sale_id, v_note
    );
  end if;
end $$;

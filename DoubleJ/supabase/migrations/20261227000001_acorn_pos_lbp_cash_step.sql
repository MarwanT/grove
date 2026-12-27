-- Acorn POS — LBP payments are taken to the host's cash step.
--
-- Prices are USD, so an LBP payment is a conversion that rarely lands on a note: a $1.11
-- can at 90,000 is 99,900 LL. The customer hands over 100,000, the ledger said 99,900,
-- and the drawer could never balance. `lbp_cash_step` is the smallest LBP amount the till
-- deals in. record_sale and amend_sale_tip record each LBP leg (the sale, the tip) to the
-- nearest multiple, so day_expected equals the cash that was asked for.
--
--   * The default is 1: whole pounds, exactly the behaviour of 20260915000001. A host opts
--     in from its own migration.
--   * amount_usd is untouched, so revenue and margin do not move; only amount_original does.
--   * Rows already written are not restated. day_expected still sums what each row holds.
--   * An LBP sale sent without amount_original now stores the converted figure rather than
--     null, so the step reaches a host path that sends only a rate.
--
-- Both bodies are 20260915000001's with the step added. `create or replace` keeps each
-- signature and its grants (proof 02).

alter table acorn_pos_settings
  add column if not exists lbp_cash_step integer not null default 1 check (lbp_cash_step >= 1);

create or replace function record_sale(p_sale jsonb, p_lines jsonb) returns uuid
language plpgsql as $$
declare
  v_sale_id  uuid := (p_sale->>'id')::uuid;
  v_at       timestamptz := coalesce(nullif(p_sale->>'occurred_at', '')::timestamptz, now());
  v_currency text := p_sale->>'currency';
  v_rate     numeric := nullif(p_sale->>'usd_lbp_rate', '')::numeric;
  v_tip      numeric := coalesce(nullif(p_sale->>'tip_usd', '')::numeric, 0);
  v_channel  text := coalesce(nullif(p_sale->>'channel', ''), 'quick');
  v_bd       date;
  v_rows     integer;
  rec        jsonb;
  v_product  uuid;
  v_qty      numeric;
  v_amount   numeric;
  v_step     numeric;
begin
  -- Serialise every sale against close_day on the settings row: a sale that waited
  -- behind a close keeps its earlier occurred_at, so the closed-interval rule files it
  -- on the closed day and the ledger trigger stale-flags that close. Without this a
  -- sale can commit after close_day read its expected total and never be flagged.
  -- One till, so global serialisation costs nothing.
  select lbp_cash_step into v_step from acorn_pos_settings where id = 1 for update;
  if not found then raise exception 'ACORN_POS_SETTINGS_MISSING'; end if;

  -- An LBP sale with neither a rate nor its native amount would vanish from BOTH legs of
  -- day_expected (the USD leg excludes it for being LBP; the LBP leg has nothing to sum).
  -- The module's schemas refuse it before the RPC; a host path gets the same answer here.
  if v_currency = 'lbp' and v_rate is null and nullif(p_sale->>'amount_original', '') is null then
    raise exception 'LBP_RATE_REQUIRED';
  end if;

  insert into sales
    (id, occurred_at, business_date, channel, currency, usd_lbp_rate,
     subtotal_usd, discount_usd, total_usd, tip_usd, note)
  values (
    v_sale_id, v_at,
    nullif(p_sale->>'business_date', '')::date,   -- null → the stamp trigger derives + opens the day
    v_channel, v_currency, v_rate,
    coalesce(nullif(p_sale->>'subtotal_usd', '')::numeric, 0),
    coalesce(nullif(p_sale->>'discount_usd', '')::numeric, 0),
    coalesce(nullif(p_sale->>'total_usd', '')::numeric, 0),
    v_tip,
    nullif(p_sale->>'note', '')
  )
  on conflict (id) do nothing
  returning business_date into v_bd;

  get diagnostics v_rows = row_count;
  if v_rows = 0 then
    -- A LIVE prior sale is a true idempotent replay: return its id, post nothing. A
    -- REOPEN-SUPERSEDED one is not "recorded" any more — the stale retry loses, the
    -- caller gets a 409 (SALE_SUPERSEDED) and a human re-decides.
    if acorn_pos_sale_replay_verdict(v_sale_id) = 'superseded' then
      raise exception 'SALE_SUPERSEDED';
    end if;
    return v_sale_id;
  end if;

  for rec in select value from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) loop
    v_product := nullif(rec->>'product_id', '')::uuid;   -- null = custom off-menu line
    v_qty     := coalesce(nullif(rec->>'qty', '')::numeric, 0);
    if v_qty <= 0 then continue; end if;
    insert into sale_lines (sale_id, product_id, qty, unit_price_usd, unit_cost_usd, label)
    values (
      v_sale_id, v_product, v_qty,
      coalesce(nullif(rec->>'unit_price_usd', '')::numeric, 0),
      coalesce(nullif(rec->>'unit_cost_usd', '')::numeric, 0),
      nullif(rec->>'label', '')
    );
  end loop;

  -- Revenue = the client's canonical total. amount_original is the native amount when
  -- the sale was paid in the secondary currency. A $0 sale posts no revenue row.
  v_amount := coalesce(nullif(p_sale->>'total_usd', '')::numeric, 0);
  if v_amount > 0 then
    insert into ledger_entries
      (occurred_at, business_date, direction, category, amount_usd, currency, amount_original, usd_lbp_rate, sale_id, note)
    values (
      v_at, v_bd, 'in', 'sale_revenue', v_amount, v_currency,
      case when v_currency = 'lbp'
           then round(round(coalesce(nullif(p_sale->>'amount_original', '')::numeric, v_amount * v_rate)) / v_step) * v_step
           else round(nullif(p_sale->>'amount_original', '')::numeric) end,
      v_rate, v_sale_id,
      nullif(p_sale->>'note', '')
    );
  end if;

  -- Tip: money to staff, not revenue — its own category (counts toward the drawer,
  -- never toward revenue or margin).
  if v_tip > 0 then
    insert into ledger_entries
      (occurred_at, business_date, direction, category, amount_usd, currency, amount_original, usd_lbp_rate, sale_id, note)
    values (
      v_at, v_bd, 'in', 'tip', v_tip, v_currency,
      case when v_currency = 'lbp' and v_rate is not null then round(round(v_tip * v_rate) / v_step) * v_step else null end,
      v_rate, v_sale_id, nullif(p_sale->>'note', '')
    );
  end if;

  return v_sale_id;
end $$;

create or replace function amend_sale_tip(p_sale_id uuid, p_tip_usd numeric) returns void
language plpgsql as $$
declare
  v_currency   text;
  v_rate       numeric;
  v_at         timestamptz;
  v_bd         date;
  v_note       text;
  v_superseded timestamptz;
  v_step       numeric;
begin
  if p_tip_usd is null or p_tip_usd < 0 then
    raise exception 'Tip must be >= 0';
  end if;

  select currency, usd_lbp_rate, occurred_at, business_date, note, superseded_at
    into v_currency, v_rate, v_at, v_bd, v_note, v_superseded
    from sales where id = p_sale_id for update;
  if not found then
    raise exception 'Sale % not found', p_sale_id;
  end if;
  -- A reopened sale's money was reversed; a tip on it would put cash back into
  -- day_expected for a sale the history hides. The stale id loses, like a stale retry.
  if v_superseded is not null then
    raise exception 'SALE_SUPERSEDED';
  end if;
  -- Serialise against close_day (after the sale row, like reopen_tab after the tab row).
  select lbp_cash_step into v_step from acorn_pos_settings where id = 1 for update;

  update sales set tip_usd = p_tip_usd where id = p_sale_id;

  delete from ledger_entries where sale_id = p_sale_id and category = 'tip';
  if p_tip_usd > 0 then
    insert into ledger_entries
      (occurred_at, business_date, direction, category, amount_usd, currency, amount_original, usd_lbp_rate, sale_id, note)
    values (
      v_at, v_bd, 'in', 'tip', p_tip_usd, v_currency,
      case when v_currency = 'lbp' and v_rate is not null then round(round(p_tip_usd * v_rate) / v_step) * v_step else null end,
      v_rate, p_sale_id, v_note
    );
  end if;
end $$;

-- Prepended to every proof by scripts/db-proofs.sh. Everything here rolls back with
-- the proof. Instants are written in the business's local time (Asia/Beirut, the
-- settings default) through lt(); the clock is the real one, so every test date lies
-- in the past and every close's closed_at is set explicitly to simulate real time.
create function pg_temp.lt(p text) returns timestamptz
  language sql immutable as $$ select p::timestamp at time zone 'Asia/Beirut' $$;

create function pg_temp.mode(p text) returns void language sql as $$
  update acorn_pos_settings set business_day_mode = p, open_business_date = null where id = 1 $$;
create function pg_temp.open_day() returns date language sql as $$
  select open_business_date from acorn_pos_settings where id = 1 $$;

-- A recorded sale through record_sale, one line of product 1. Null keys are stripped so
-- an absent key behaves exactly as the TypeScript client's omitted field.
create function pg_temp.sale(
  p_id uuid, p_at timestamptz, p_total numeric,
  p_channel text default 'quick', p_bd date default null,
  p_currency text default 'usd', p_rate numeric default null, p_tip numeric default 0,
  p_orig numeric default null
) returns uuid language plpgsql as $$
begin
  return record_sale(
    jsonb_strip_nulls(jsonb_build_object(
      'id', p_id, 'occurred_at', p_at, 'currency', p_currency, 'usd_lbp_rate', p_rate,
      'subtotal_usd', p_total, 'total_usd', p_total, 'tip_usd', p_tip,
      'channel', p_channel, 'business_date', p_bd, 'amount_original', p_orig)),
    jsonb_build_array(jsonb_build_object(
      'product_id', '00000000-0000-4000-8000-000000000001', 'qty', 1,
      'unit_price_usd', p_total, 'unit_cost_usd', 1)));
end $$;

-- A day_closes row with an explicit closed_at (zero figures): simulates a close taken
-- at that real-time instant, which close_day (closed_at = now()) cannot express here.
create function pg_temp.closed(p_date date, p_closed_at timestamptz) returns uuid language sql as $$
  insert into day_closes (business_date, counted_usd, counted_lbp, expected_usd, expected_lbp,
                          variance_usd, variance_lbp, closed_at)
  values (p_date, 0, 0, 0, 0, 0, 0, p_closed_at) returning id $$;

-- Asserts that p_sql raises an error whose message matches p_like.
create function pg_temp.raises(p_sql text, p_like text) returns void language plpgsql as $$
declare v_raised boolean := false;
begin
  begin
    execute p_sql;
  exception when others then
    v_raised := true;
    if sqlerrm not like p_like then
      raise exception 'raised "%" — wanted %', sqlerrm, p_like;
    end if;
  end;
  if not v_raised then raise exception 'expected a refusal like "%" from: %', p_like, p_sql; end if;
end $$;

-- A tab with two lines (2 × product 1 at $3, 1 × product 2 at $5 = $11).
create function pg_temp.tab(p_id uuid, p_opened_at timestamptz default now()) returns void language sql as $$
  insert into tabs (id, label, opened_at) values (p_id, 'T' || left(p_id::text, 4), p_opened_at);
  insert into tab_items (id, tab_id, product_id, qty, unit_price_usd, delivered_qty) values
    ((overlay(p_id::text placing '1' from 36))::uuid, p_id, '00000000-0000-4000-8000-000000000001', 2, 3, 2),
    ((overlay(p_id::text placing '2' from 36))::uuid, p_id, '00000000-0000-4000-8000-000000000002', 1, 5, 0);
$$;
-- The priced lines a checkout sends: the tab's CURRENT items.
create function pg_temp.tab_lines(p_tab uuid) returns jsonb language sql as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'tab_item_id', id, 'product_id', product_id, 'label', label, 'qty', qty,
    'unit_price_usd', coalesce(unit_price_usd, 0), 'unit_cost_usd', 1)), '[]'::jsonb)
  from tab_items where tab_id = p_tab $$;
create function pg_temp.tab_sale(p_id uuid, p_at timestamptz, p_total numeric) returns jsonb language sql as $$
  select jsonb_build_object('id', p_id, 'occurred_at', p_at, 'currency', 'usd',
                            'subtotal_usd', p_total, 'total_usd', p_total) $$;

insert into products (id, name, retail_price, unit_cost_usd) values
  ('00000000-0000-4000-8000-000000000001', 'Espresso', 3, 1),
  ('00000000-0000-4000-8000-000000000002', 'Cake',     5, 2);

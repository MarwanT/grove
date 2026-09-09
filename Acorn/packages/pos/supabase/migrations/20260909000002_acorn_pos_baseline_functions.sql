-- Acorn POS baseline 2/3 — functions.
--
-- Every money path is one SQL function so a sale, a checkout, a split payment, a reopen
-- and a close are each atomic. The bodies are Mallool's last-link migrations with the
-- bakery branches removed (no order handover, no inventory movements, no cost classes)
-- and the business-day model added. The deltas a Mallool reader will notice are listed
-- in docs/migrations.md.
--
-- `create or replace` keeps each signature stable so no accidental overload appears;
-- the two list functions change their return type and are dropped first.

-- ── Business-day helpers ─────────────────────────────────────────────────────
create or replace function acorn_pos_day_end(p_date date) returns timestamptz
language sql stable as $$
  select (p_date + time '23:59')::timestamp at time zone acorn_pos_time_zone()
$$;

-- The day an instant belongs to.
--   calendar mode: its local calendar date, always.
--   explicit mode: the day that was still open at that instant —
--     1. a day is open and precedes the instant's local date (a forgotten close, or
--        simply trade past midnight) → that day;
--     2. else the instant fell before the close of an earlier day that had activity
--        (a 00:30 sale drained after the 01:00 close) → that day; the earliest wins;
--     3. else the local date.
-- Rule 2 exists for the late drain: at insert time the day has already been closed,
-- so the open-day state no longer says what was open at the instant. It considers
-- only days with activity because a gap day closed with zeroes long after the fact
-- was never open — without that filter, closing last week's gaps this afternoon
-- would capture this morning's late-drained sales.
-- The open day is state (`open_business_date`), not inference from the sales table:
-- inferring "most recent unclosed date with activity" is hijacked by any backdated
-- sale and scans every earlier sale.
create or replace function acorn_pos_business_date(p_at timestamptz) returns date
language plpgsql stable as $$
declare
  v_mode text;
  v_open date;
  v_d    date;
  v_c    date;
begin
  select business_day_mode, open_business_date into v_mode, v_open
    from acorn_pos_settings where id = 1;
  if v_mode is null then raise exception 'ACORN_POS_SETTINGS_MISSING'; end if;

  v_d := acorn_pos_local_date(p_at);
  if v_mode = 'calendar' then return v_d; end if;

  if v_open is not null and v_open < v_d then return v_open; end if;

  select dc.business_date into v_c
    from day_closes dc
   where dc.closed_at > p_at
     and dc.business_date < v_d
     and (exists (select 1 from sales s where s.business_date = dc.business_date)
          or exists (select 1 from tabs t where t.business_date = dc.business_date))
   order by dc.business_date
   limit 1;
  if v_c is not null then return v_c; end if;

  return v_d;
end $$;

-- Stamps `business_date` on sales and tabs at insert when the writer did not (record_sale,
-- sync_tab, a direct insert, a host's own path all pass through here). In explicit mode
-- the first stamp on a day with no close OPENS it. A writer that sets business_date
-- itself (a backdated sale) does not open anything. The settings-row update is the lock.
-- The day is not reopened by a sale rung after that day's close (the ledger trigger
-- stale-flags the close instead) — otherwise every later close would be refused with
-- "close it first" for a day that cannot be closed twice.
create or replace function acorn_pos_stamp_business_date() returns trigger
language plpgsql as $$
declare
  v_at timestamptz;
begin
  if new.business_date is null then
    if tg_table_name = 'tabs' then
      v_at := new.opened_at;
    else
      v_at := new.occurred_at;
    end if;
    new.business_date := acorn_pos_business_date(coalesce(v_at, now()));
    update acorn_pos_settings
       set open_business_date = new.business_date, updated_at = now()
     where id = 1
       and business_day_mode = 'explicit'
       and open_business_date is null
       and not exists (select 1 from day_closes where business_date = new.business_date);
  end if;
  return new;
end $$;

-- ── The replay verdict ───────────────────────────────────────────────────────
-- 'none' = no such sale; 'replay' = recorded and live (an idempotent retry returns it);
-- 'superseded' = its revenue was reversed by a reopen, so it is NOT "recorded" and a
-- retry must not close a tab against it. record_sale's on-conflict branch asks this; a
-- host wrapping record_sale can ask it too.
create or replace function acorn_pos_sale_replay_verdict(p_sale_id uuid) returns text
language plpgsql stable as $$
declare v_superseded timestamptz; v_found boolean;
begin
  select true, superseded_at into v_found, v_superseded from sales where id = p_sale_id;
  if v_found is null then return 'none'; end if;
  return case when v_superseded is null then 'replay' else 'superseded' end;
end $$;

-- ── record_sale: the one function every money path shares ────────────────────
-- Idempotent on the CLIENT-minted sale id; header total is independent of the line sum
-- (a comped $0 line is still a line). Costs are computed by the host's CostPort in TS
-- and passed in as unit_cost_usd, never trusted from the browser.
-- p_sale keys: id, occurred_at?, currency, usd_lbp_rate?, subtotal_usd?, discount_usd?,
--   total_usd, tip_usd?, amount_original?, note?, channel? ('quick' default),
--   business_date? (a backdated sale; otherwise the stamp trigger derives it).
-- p_lines: [{product_id?, label?, qty, unit_price_usd?, unit_cost_usd?}] (extra keys ignored).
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
begin
  -- Serialise every sale against close_day on the settings row: a sale that waited
  -- behind a close keeps its earlier occurred_at, so the closed-interval rule files it
  -- on the closed day and the ledger trigger stale-flags that close. Without this a
  -- sale can commit after close_day read its expected total and never be flagged.
  -- One till, so global serialisation costs nothing.
  perform 1 from acorn_pos_settings where id = 1 for update;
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
      nullif(p_sale->>'amount_original', '')::numeric, v_rate, v_sale_id,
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
      case when v_currency = 'lbp' and v_rate is not null then v_tip * v_rate else null end,
      v_rate, v_sale_id, nullif(p_sale->>'note', '')
    );
  end if;

  return v_sale_id;
end $$;

-- ── checkout_tab: ONE sale for the whole tab, revalidated inside the tab lock ──
-- The (tab_item_id, qty) set in p_lines must exactly equal the tab's current items, or
-- the function raises TAB_CHANGED and the caller re-prices from a fresh read: a checkout
-- that waited out a concurrent split payment would otherwise book the just-paid lines a
-- second time. Idempotent: a retry on an already-closed tab returns its recorded sale.
create or replace function checkout_tab(p_tab_id uuid, p_sale jsonb, p_lines jsonb) returns uuid
language plpgsql as $$
declare
  v_status  text;
  v_sale_id uuid;
begin
  select status, sale_id into v_status, v_sale_id from tabs where id = p_tab_id for update;
  if v_status is null then
    raise exception 'Tab % not found', p_tab_id;
  end if;
  if v_status = 'void' then
    raise exception 'TAB_VOID';   -- a cancelled tab has no sale to return: never a NULL "success"
  end if;
  if v_status <> 'open' then
    return v_sale_id;   -- already closed: idempotent no-op
  end if;
  if jsonb_array_length(coalesce(p_lines, '[]'::jsonb)) = 0 then
    raise exception 'TAB_EMPTY';  -- the header total is independent of the lines by design; an
  end if;                         -- empty checkout would book revenue against nothing

  -- The revalidation: the DISTINCT ids in p_lines must be exactly the tab's items (no
  -- duplicate can stand in for a missing line), and every priced line must match the live
  -- row's qty, product and — when the tab holds one — unit price, so nothing removed,
  -- added, re-quantified or re-priced since pricing can be recorded.
  if (select count(*) from tab_items where tab_id = p_tab_id)
       <> (select count(distinct l->>'tab_item_id') from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) l)
     or jsonb_array_length(coalesce(p_lines, '[]'::jsonb))
       <> (select count(distinct l->>'tab_item_id') from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) l)
     or exists (
       select 1
       from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) l
       left join tab_items ti
         on ti.id = (l->>'tab_item_id')::uuid and ti.tab_id = p_tab_id
       where ti.id is null
          or ti.qty <> (l->>'qty')::numeric
          or ti.product_id is distinct from nullif(l->>'product_id', '')::uuid
          or (ti.unit_price_usd is not null
              and ti.unit_price_usd <> coalesce(nullif(l->>'unit_price_usd', '')::numeric, 0))
     )
  then
    raise exception 'TAB_CHANGED';
  end if;

  v_sale_id := record_sale(p_sale || '{"channel":"tab"}'::jsonb, p_lines);
  update sales set tab_id = p_tab_id where id = v_sale_id;
  -- The tab closes at the sale's instant (an offline checkout drained late carries its
  -- tap time), so the Tables history and the sale agree on the day.
  update tabs
     set status    = 'closed',
         closed_at = coalesce(nullif(p_sale->>'occurred_at', '')::timestamptz, now()),
         sale_id   = v_sale_id
   where id = p_tab_id;
  return v_sale_id;
end $$;

-- ── pay_tab_items: a split payment — some lines now, the rest stay on the tab ──
create or replace function pay_tab_items(p_tab_id uuid, p_sale jsonb, p_lines jsonb) returns uuid
language plpgsql as $$
declare
  v_status    text;
  v_sale_id   uuid := (p_sale->>'id')::uuid;
  v_line      jsonb;
  v_have      numeric;
  v_remaining integer;
begin
  select status into v_status from tabs where id = p_tab_id for update;
  if v_status is null then raise exception 'Tab % not found', p_tab_id; end if;

  -- Retry guard FIRST (before the open-check): a retried request whose sale already
  -- posted — including the split that closed the tab — returns the same id, so a
  -- lost-response re-tap is a true no-op. A superseded sale is NOT "recorded" (its money
  -- was reversed by a reopen); filtered here, the replay falls through to record_sale's
  -- own verdict, which raises.
  if v_sale_id is not null and exists (select 1 from sales where id = v_sale_id and tab_id = p_tab_id
                                        and superseded_at is null) then
    return v_sale_id;
  end if;

  if v_status <> 'open' then raise exception 'This tab is not open.'; end if;

  -- Validate + lock each line against the tab's CURRENT qty (not the caller's stale
  -- read), so two devices cannot over-draw the same tab. Before record_sale, so a
  -- rejection rolls the whole transaction back with no sale posted.
  for v_line in select value from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) loop
    select qty into v_have from tab_items
     where id = (v_line->>'tab_item_id')::uuid and tab_id = p_tab_id
     for update;
    if v_have is null then
      raise exception 'An item is no longer on this tab — reload and try again.';
    end if;
    if coalesce((v_line->>'qty')::numeric, 0) <= 0 then
      raise exception 'Paying a non-positive quantity.';   -- qty - (-n) would add units to the tab
    end if;
    if (v_line->>'qty')::numeric > v_have then
      raise exception 'Paying more than is on the tab.';
    end if;
  end loop;

  v_sale_id := record_sale(p_sale || '{"channel":"tab"}'::jsonb, p_lines);
  update sales set tab_id = p_tab_id where id = v_sale_id;

  -- Remove the paid quantities (keyed by tab_item id so custom + duplicate lines are
  -- unambiguous); drop any line that reaches zero. Delete FIRST so the update only
  -- touches surviving lines.
  for v_line in select value from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) loop
    delete from tab_items
     where id = (v_line->>'tab_item_id')::uuid and tab_id = p_tab_id
       and qty <= (v_line->>'qty')::numeric;
    update tab_items
       set qty           = qty - (v_line->>'qty')::numeric,
           -- Paid units take their served status with them: pay for 2 of 3 with 2
           -- carried out and the remaining one is NOT served. greatest() floors it;
           -- the clamp trigger caps it.
           delivered_qty = greatest(delivered_qty - (v_line->>'qty')::numeric, 0)
     where id = (v_line->>'tab_item_id')::uuid and tab_id = p_tab_id;
  end loop;

  -- Nothing left to pay → close the tab (its last split sale becomes tabs.sale_id).
  select count(*) into v_remaining from tab_items where tab_id = p_tab_id;
  if v_remaining = 0 then
    update tabs
       set status    = 'closed',
           closed_at = coalesce(nullif(p_sale->>'occurred_at', '')::timestamptz, now()),
           sale_id   = v_sale_id
     where id = p_tab_id;
  end if;

  return v_sale_id;
end $$;

-- ── sync_tab: the device's whole tab replaces the server's copy ──────────────
-- The IndexedDB tab is the source of truth while a tab is open, so any column the client
-- does not send back is wiped on the next sync — that is why delivery state travels in
-- this payload. Returns the tab's status after the sync ('closed' short-circuits: a tab
-- another device checked out is never overwritten).
create or replace function sync_tab(p_tab jsonb, p_items jsonb) returns text
language plpgsql as $$
declare
  v_id     uuid := (p_tab->>'id')::uuid;
  v_status text;
begin
  select status into v_status from tabs where id = v_id for update;
  if v_status = 'closed' then
    return 'closed';
  end if;

  insert into tabs (id, label, status, note, opened_at)
  values (
    v_id, p_tab->>'label', coalesce(p_tab->>'status', 'open'),
    nullif(p_tab->>'note', ''),
    coalesce(nullif(p_tab->>'opened_at', '')::timestamptz, now())
  )
  on conflict (id) do update
    set label     = excluded.label,
        note      = excluded.note,
        status    = case when tabs.status = 'open' then excluded.status else tabs.status end,
        closed_at = case when excluded.status = 'void' then now() else tabs.closed_at end;

  delete from tab_items where tab_id = v_id;
  insert into tab_items (id, tab_id, product_id, qty, unit_price_usd, label, delivered_qty)
  select (e->>'id')::uuid, v_id, nullif(e->>'product_id', '')::uuid,
         (e->>'qty')::numeric, nullif(e->>'unit_price_usd', '')::numeric,
         nullif(e->>'label', ''),
         -- Clamp rather than trust: never more delivered than ordered, never negative.
         least(
           greatest(coalesce(nullif(e->>'delivered_qty', '')::numeric, 0), 0),
           (e->>'qty')::numeric
         )
  from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) e;

  return (select status from tabs where id = v_id);
end $$;

-- ── reopen_tab: reverse the live sale, the tab is editable again ─────────────
-- The superseded sale row and its lines stay for the audit trail. Idempotent: anything
-- but a closed tab with a live sale is a no-op.
create or replace function reopen_tab(p_tab_id uuid) returns void
language plpgsql as $$
declare
  v_status  text;
  v_sale_id uuid;
begin
  select status, sale_id into v_status, v_sale_id from tabs where id = p_tab_id for update;
  if v_status is null then
    raise exception 'Tab % not found', p_tab_id;
  end if;
  if v_status <> 'closed' or v_sale_id is null then
    return;
  end if;

  -- Serialise against close_day (the same row record_sale locks, taken AFTER the tab row —
  -- the tab → settings order checkout_tab and pay_tab_items use). Without it this reversal
  -- can land between close_day's expected read and its insert: the close books the old
  -- total, the stale trigger fires before the close row exists and flags nothing, and the
  -- day closes over a tab that is open again.
  perform 1 from acorn_pos_settings where id = 1 for update;

  -- Reverse revenue + tip (the ledger trigger stale-flags the day's close).
  delete from ledger_entries where sale_id = v_sale_id and category in ('sale_revenue', 'tip');

  update sales set superseded_at = now() where id = v_sale_id;
  update tabs set status = 'open', sale_id = null, closed_at = null where id = p_tab_id;

  -- A split payment DELETES each item as it is paid, so a fully-split tab reopens empty
  -- and reversing the revenue would strand the goods. Rebuild the tab from the sale just
  -- superseded so items ⇄ revenue stay symmetric. No-op for a normal checkout (its items
  -- were never removed). Restored units come back marked served: they were paid for.
  if not exists (select 1 from tab_items where tab_id = p_tab_id) then
    insert into tab_items (tab_id, product_id, qty, unit_price_usd, label, delivered_qty)
    select p_tab_id, sl.product_id, sl.qty, sl.unit_price_usd, sl.label, sl.qty
    from sale_lines sl
    where sl.sale_id = v_sale_id;
  end if;
end $$;

-- ── amend_sale_tip: rewrite the tip and its single ledger row ────────────────
create or replace function amend_sale_tip(p_sale_id uuid, p_tip_usd numeric) returns void
language plpgsql as $$
declare
  v_currency   text;
  v_rate       numeric;
  v_at         timestamptz;
  v_bd         date;
  v_note       text;
  v_superseded timestamptz;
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
  perform 1 from acorn_pos_settings where id = 1 for update;

  update sales set tip_usd = p_tip_usd where id = p_sale_id;

  delete from ledger_entries where sale_id = p_sale_id and category = 'tip';
  if p_tip_usd > 0 then
    insert into ledger_entries
      (occurred_at, business_date, direction, category, amount_usd, currency, amount_original, usd_lbp_rate, sale_id, note)
    values (
      v_at, v_bd, 'in', 'tip', p_tip_usd, v_currency,
      case when v_currency = 'lbp' and v_rate is not null then p_tip_usd * v_rate else null end,
      v_rate, p_sale_id, v_note
    );
  end if;
end $$;

-- ── amend_sale_date: move a sale to another day (warn-don't-block posture) ───
-- The ledger move stale-flags the origin AND destination closes in one statement;
-- amend_day_close (re-count) is the repair. The new business date is the local
-- calendar date of the chosen instant: the editor picks a day, not a trading session.
create or replace function amend_sale_date(p_sale_id uuid, p_occurred_at timestamptz) returns void
language plpgsql as $$
declare v_bd date;
begin
  if p_occurred_at is null then
    raise exception 'A date is required';
  end if;

  perform 1 from sales where id = p_sale_id for update;
  if not found then
    raise exception 'Sale % not found', p_sale_id;
  end if;
  -- Serialise against close_day (after the sale row).
  perform 1 from acorn_pos_settings where id = 1 for update;

  -- The tab follows its sale (closed_at AND business_date), so the Tables history, the
  -- sale and close_day's open-tab guard agree on the day.
  v_bd := acorn_pos_local_date(p_occurred_at);
  update sales          set occurred_at = p_occurred_at, business_date = v_bd where id      = p_sale_id;
  update ledger_entries set occurred_at = p_occurred_at, business_date = v_bd where sale_id = p_sale_id;
  update tabs           set closed_at   = p_occurred_at, business_date = v_bd where sale_id = p_sale_id;
end $$;

-- ── Day close ────────────────────────────────────────────────────────────────
-- Each currency reconciles in its own native units; the USD equivalent is derived
-- afterwards. Reconciling via one converted total would manufacture a variance out of
-- FX drift alone.
create or replace function day_expected(p_business_date date)
returns table (expected_usd numeric, expected_lbp numeric)
language sql stable as $$
  select
    coalesce(sum(case when coalesce(currency, 'usd') = 'usd' then amount_usd else 0 end), 0),
    coalesce(sum(case when currency = 'lbp'
                      then coalesce(amount_original, amount_usd * usd_lbp_rate)
                      else 0 end), 0)
  from ledger_entries
  where category in ('sale_revenue', 'tip')
    and business_date = p_business_date;
$$;

-- Guards (both modes unless stated): counted cash non-negative; no open tab on the date
-- or earlier (revenue neither collected nor in the drawer); not a future date; in
-- explicit mode an earlier day still open must be closed first. A date with no activity
-- may be closed with zeroes. Closing the open day clears it.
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
  v_mode         text;
  v_open         date;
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

  -- The same row record_sale locks: no sale commits between reading expected and
  -- writing the close.
  select business_day_mode, open_business_date into v_mode, v_open
    from acorn_pos_settings where id = 1 for update;
  if v_mode is null then raise exception 'ACORN_POS_SETTINGS_MISSING'; end if;

  if p_business_date > acorn_pos_local_date(now()) then
    raise exception 'Cannot close a future date';
  end if;
  if v_mode = 'explicit' and v_open is not null and v_open < p_business_date then
    raise exception 'Close % first — that day is still open', v_open;
  end if;

  select count(*) into v_open_tabs
  from tabs
  where status = 'open' and business_date <= p_business_date;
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

  -- Post the variance so the ledger's cash position tracks physical reality.
  if v_var_total <> 0 then
    insert into ledger_entries
      (occurred_at, business_date, direction, category, amount_usd, note)
    values (
      acorn_pos_day_end(p_business_date), p_business_date,
      case when v_var_total > 0 then 'in' else 'out' end,
      'cash_variance',
      abs(v_var_total),
      coalesce(nullif(btrim(p_note), ''), 'Day close variance')
    );
  end if;

  if v_open = p_business_date then
    update acorn_pos_settings set open_business_date = null, updated_at = now() where id = 1;
  end if;

  return v_id;
end $$;

-- Re-count a closed day: re-reads expected (so a stale close becomes accurate again),
-- clears the sign-off, replaces the posted variance. `closed_at` is untouched — the
-- business-day rule keys on the FIRST close instant; `amended_at` records the re-count.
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
    amended_at   = now(),
    closed_by    = coalesce(p_amended_by, closed_by),
    reviewed_at  = null,          -- a re-count invalidates the previous sign-off
    reviewed_by  = null,
    stale_at     = null           -- expected was just re-read, so it matches again
  where id = p_id;

  -- Replace the posted variance rather than adding a second one. The staleness trigger
  -- ignores cash_variance, so this cannot mark the close stale again.
  delete from ledger_entries
  where category = 'cash_variance' and business_date = v_date;

  if v_var_total <> 0 then
    insert into ledger_entries
      (occurred_at, business_date, direction, category, amount_usd, note)
    values (
      acorn_pos_day_end(v_date), v_date,
      case when v_var_total > 0 then 'in' else 'out' end,
      'cash_variance',
      abs(v_var_total),
      coalesce(nullif(btrim(p_note), ''), 'Day close variance (amended)')
    );
  end if;

  return p_id;
end $$;

-- A trigger on ledger_entries rather than edits inside reopen_tab / amend_sale_tip: it
-- catches every past and future writer and cannot be forgotten by a new one.
-- `cash_variance` is excluded or close_day would instantly mark its own close stale.
create or replace function mark_day_close_stale() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_old date;
  v_new date;
begin
  if TG_OP <> 'INSERT' and old.category in ('sale_revenue', 'tip') then
    v_old := old.business_date;
  end if;
  if TG_OP <> 'DELETE' and new.category in ('sale_revenue', 'tip') then
    v_new := new.business_date;
  end if;

  -- An UPDATE that moves a sale across days invalidates both.
  update day_closes set stale_at = now()
  where business_date in (v_old, v_new) and stale_at is null;

  return case when TG_OP = 'DELETE' then old else new end;
end $$;

-- The floor for every tab_items writer, present and future: never delivered > qty.
create or replace function clamp_tab_item_delivered() returns trigger
language plpgsql as $$
begin
  new.delivered_qty := least(greatest(coalesce(new.delivered_qty, 0), 0), new.qty);
  return new;
end $$;

-- ── Reads ────────────────────────────────────────────────────────────────────
-- Return types change from Mallool's, so the old signatures are dropped first.
drop function if exists list_pos_sales(timestamptz, integer);
drop function if exists list_quick_sales(timestamptz, integer);

-- Every completed POS sale (quick and tab), newest first, windowed by p_since and/or one
-- business date. Superseded versions are hidden.
create or replace function list_pos_sales(
  p_since         timestamptz default null,
  p_limit         integer     default 2000,
  p_business_date date        default null
) returns table (
  id            uuid,
  occurred_at   timestamptz,
  business_date date,
  channel       text,
  tab_id        uuid,
  tab_label     text,
  currency      text,
  total_usd     numeric,
  discount_usd  numeric,
  tip_usd       numeric,
  note          text,
  lines         jsonb
) language sql stable as $$
  select s.id, s.occurred_at, s.business_date, s.channel, s.tab_id, t.label as tab_label, s.currency,
         s.total_usd, s.discount_usd, s.tip_usd, s.note,
         coalesce((
           select jsonb_agg(
                    jsonb_build_object(
                      'qty',            sl.qty,
                      'name',           coalesce(p.name, sl.label, 'Custom item'),
                      'unit_price_usd', sl.unit_price_usd
                    ) order by sl.created_at
                  )
           from sale_lines sl
           left join products p on p.id = sl.product_id
           where sl.sale_id = s.id
         ), '[]'::jsonb) as lines
  from sales s
  left join tabs t on t.id = s.tab_id
  where s.channel in ('quick', 'tab')
    and s.superseded_at is null
    and (p_since is null or s.occurred_at >= p_since)
    and (p_business_date is null or s.business_date = p_business_date)
  order by s.occurred_at desc
  limit greatest(p_limit, 0)
$$;

-- Counter sales only. `channel = 'quick'` replaces Mallool's tabs anti-join, which
-- mis-filed earlier split payments as quick sales.
create or replace function list_quick_sales(
  p_since timestamptz default null,
  p_limit integer     default 1000
) returns table (
  id uuid, occurred_at timestamptz, business_date date, currency text,
  total_usd numeric, discount_usd numeric, tip_usd numeric, note text, lines jsonb
) language sql stable as $$
  select s.id, s.occurred_at, s.business_date, s.currency, s.total_usd, s.discount_usd, s.tip_usd, s.note,
         coalesce((
           select jsonb_agg(
                    jsonb_build_object(
                      'qty',            sl.qty,
                      'name',           coalesce(p.name, sl.label, 'Custom item'),
                      'unit_price_usd', sl.unit_price_usd
                    ) order by sl.created_at
                  )
           from sale_lines sl
           left join products p on p.id = sl.product_id
           where sl.sale_id = s.id
         ), '[]'::jsonb) as lines
  from sales s
  where s.superseded_at is null
    and s.channel = 'quick'
    and (p_since is null or s.occurred_at >= p_since)
  order by s.occurred_at desc
  limit greatest(p_limit, 0)
$$;

-- Channel-agnostic aggregates (a host's stats count every live sale).
create or replace function sales_revenue_cogs(
  p_from timestamptz default null,
  p_to   timestamptz default null
) returns table (revenue numeric, cogs numeric, sale_count bigint, item_count numeric)
language sql stable as $$
  with win as (
    select id, total_usd
    from sales
    where superseded_at is null
      and (p_from is null or occurred_at >= p_from)
      and (p_to   is null or occurred_at <  p_to)
  )
  select
    coalesce((select sum(total_usd) from win), 0)::numeric                    as revenue,
    coalesce((select sum(sl.qty * sl.unit_cost_usd)
              from sale_lines sl join win on win.id = sl.sale_id), 0)::numeric as cogs,
    (select count(*) from win)                                                as sale_count,
    coalesce((select sum(sl.qty)
              from sale_lines sl join win on win.id = sl.sale_id), 0)::numeric as item_count
$$;

create or replace function top_products_by_revenue(
  p_from  timestamptz default null,
  p_to    timestamptz default null,
  p_limit integer     default 10
) returns table (product_id uuid, name text, qty numeric, revenue numeric)
language sql stable as $$
  select sl.product_id, coalesce(p.name, sl.label, 'Custom item') as name,
         sum(sl.qty)::numeric as qty,
         sum(
           sl.qty * sl.unit_price_usd
           * case when s.subtotal_usd > 0 then s.total_usd / s.subtotal_usd else 1 end
         )::numeric as revenue
  from sale_lines sl
  join sales s     on s.id = sl.sale_id
  left join products p on p.id = sl.product_id
  where s.superseded_at is null
    and (p_from is null or s.occurred_at >= p_from)
    and (p_to   is null or s.occurred_at <  p_to)
  group by sl.product_id, coalesce(p.name, sl.label, 'Custom item')
  order by revenue desc
  limit greatest(p_limit, 0)
$$;

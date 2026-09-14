-- Acorn POS baseline 3/3 — triggers, defaults, grants.
--
-- Last because the triggers reference file 2's functions, and because the grant pairs
-- must cover every function the two earlier files created.

-- ── Triggers ─────────────────────────────────────────────────────────────────
drop trigger if exists acorn_pos_stamp_sales on sales;
create trigger acorn_pos_stamp_sales
  before insert on sales
  for each row execute function acorn_pos_stamp_business_date();

drop trigger if exists acorn_pos_stamp_tabs on tabs;
create trigger acorn_pos_stamp_tabs
  before insert on tabs
  for each row execute function acorn_pos_stamp_business_date();

drop trigger if exists ledger_marks_close_stale on ledger_entries;
create trigger ledger_marks_close_stale
  after insert or update or delete on ledger_entries
  for each row execute function mark_day_close_stale();

drop trigger if exists tab_items_clamp_delivered on tab_items;
create trigger tab_items_clamp_delivered
  before insert or update on tab_items
  for each row execute function clamp_tab_item_delivered();

-- ── Defaults ─────────────────────────────────────────────────────────────────
-- tabs.business_date and sales.business_date carry NO column default on purpose: a
-- default would pre-empt the stamp trigger, and only the trigger opens the explicit day.

-- ── Grants on the tables: DML for the server role only ───────────────────────
-- Not left to Supabase's default privileges: on current Postgres images a table created
-- by `postgres` gives service_role only TRUNCATE/REFERENCES/TRIGGER/MAINTAIN, and the
-- older images gave anon and authenticated full DML. Both are wrong for this module —
-- every data call goes through the host's server on the secret key, so service_role
-- gets DML explicitly and the browser roles get none (RLS with zero policies stays on as
-- the second lock). Sequences: the code columns default to nextval().
revoke select, insert, update, delete on table
  acorn_pos_settings, menu_sections, products, sales, tabs, tab_items, sale_lines, ledger_entries, day_closes
  from public, anon, authenticated;
grant select, insert, update, delete on table
  acorn_pos_settings, menu_sections, products, sales, tabs, tab_items, sale_lines, ledger_entries, day_closes
  to service_role;
revoke all on sequence menu_sections_code_seq, products_code_seq from public, anon, authenticated;
grant usage, select, update on sequence menu_sections_code_seq, products_code_seq to service_role;

-- ── Grants: the load-bearing lock on every function ──────────────────────────
-- Supabase grants EXECUTE to public on new functions by default, so `anon` and
-- `authenticated` could call any money RPC straight from the browser with the
-- publishable key. Each pair below revokes that and grants only `service_role`, which
-- the host's server client uses. The `alter default privileges` line is a backstop for
-- functions a host adds later; the explicit pairs are the lock.
revoke all on function acorn_pos_time_zone()                                    from public, anon, authenticated;
grant execute on function acorn_pos_time_zone()                                 to service_role;
revoke all on function acorn_pos_local_date(timestamptz)                        from public, anon, authenticated;
grant execute on function acorn_pos_local_date(timestamptz)                     to service_role;
revoke all on function acorn_pos_day_end(date)                                  from public, anon, authenticated;
grant execute on function acorn_pos_day_end(date)                               to service_role;
revoke all on function acorn_pos_business_date(timestamptz)                     from public, anon, authenticated;
grant execute on function acorn_pos_business_date(timestamptz)                  to service_role;
revoke all on function acorn_pos_stamp_business_date()                          from public, anon, authenticated;
grant execute on function acorn_pos_stamp_business_date()                       to service_role;
revoke all on function acorn_pos_sale_replay_verdict(uuid)                      from public, anon, authenticated;
grant execute on function acorn_pos_sale_replay_verdict(uuid)                   to service_role;
revoke all on function record_sale(jsonb, jsonb)                                from public, anon, authenticated;
grant execute on function record_sale(jsonb, jsonb)                             to service_role;
revoke all on function checkout_tab(uuid, jsonb, jsonb)                         from public, anon, authenticated;
grant execute on function checkout_tab(uuid, jsonb, jsonb)                      to service_role;
revoke all on function pay_tab_items(uuid, jsonb, jsonb)                        from public, anon, authenticated;
grant execute on function pay_tab_items(uuid, jsonb, jsonb)                     to service_role;
revoke all on function sync_tab(jsonb, jsonb)                                   from public, anon, authenticated;
grant execute on function sync_tab(jsonb, jsonb)                                to service_role;
revoke all on function reopen_tab(uuid)                                         from public, anon, authenticated;
grant execute on function reopen_tab(uuid)                                      to service_role;
revoke all on function amend_sale_tip(uuid, numeric)                            from public, anon, authenticated;
grant execute on function amend_sale_tip(uuid, numeric)                         to service_role;
revoke all on function amend_sale_date(uuid, timestamptz)                       from public, anon, authenticated;
grant execute on function amend_sale_date(uuid, timestamptz)                    to service_role;
revoke all on function day_expected(date)                                       from public, anon, authenticated;
grant execute on function day_expected(date)                                    to service_role;
revoke all on function close_day(date, numeric, numeric, numeric, text, uuid)   from public, anon, authenticated;
grant execute on function close_day(date, numeric, numeric, numeric, text, uuid) to service_role;
revoke all on function amend_day_close(uuid, numeric, numeric, numeric, text, uuid) from public, anon, authenticated;
grant execute on function amend_day_close(uuid, numeric, numeric, numeric, text, uuid) to service_role;
revoke all on function mark_day_close_stale()                                   from public, anon, authenticated;
grant execute on function mark_day_close_stale()                                to service_role;
revoke all on function clamp_tab_item_delivered()                               from public, anon, authenticated;
grant execute on function clamp_tab_item_delivered()                            to service_role;
revoke all on function list_pos_sales(timestamptz, integer, date)               from public, anon, authenticated;
grant execute on function list_pos_sales(timestamptz, integer, date)            to service_role;
revoke all on function list_quick_sales(timestamptz, integer)                   from public, anon, authenticated;
grant execute on function list_quick_sales(timestamptz, integer)                to service_role;
revoke all on function sales_revenue_cogs(timestamptz, timestamptz)             from public, anon, authenticated;
grant execute on function sales_revenue_cogs(timestamptz, timestamptz)          to service_role;
revoke all on function top_products_by_revenue(timestamptz, timestamptz, integer) from public, anon, authenticated;
grant execute on function top_products_by_revenue(timestamptz, timestamptz, integer) to service_role;

alter default privileges in schema public revoke execute on functions from public;

# The SQL baseline

Three idempotent files in `supabase/migrations/`, pinned by `CHECKSUMS`
(`src/migrationsChecksum.test.ts` fails on a changed byte — a shipped migration is
immutable; a change is a new file).

| File | Holds |
|---|---|
| `20260909000001_acorn_pos_baseline_tables.sql` | `acorn_pos_settings` (+ seed row) and the two pure helpers the backfills need (`acorn_pos_time_zone`, `acorn_pos_local_date`); sequences; `menu_sections`, `products`, `sales`, `tabs`, `sales.tab_id` (guarded named FK), `tab_items`, `sale_lines`, `ledger_entries`, `day_closes`; the convergence blocks (add → backfill → set not null → default) for `sales.channel`, `sales.business_date`, `ledger_entries.business_date`, `tabs.business_date`, `day_closes.amended_at`, `products.unit_cost_usd`; indexes; RLS on nine tables (zero policies) |
| `…000002_acorn_pos_baseline_functions.sql` | the other 20 functions (below); drops the two list functions first because their return types changed |
| `…000003_acorn_pos_baseline_triggers_defaults_grants.sql` | the four triggers; the explicit revoke/grant pair for all 22 functions; the default-privileges backstop |
| `20260915000001_acorn_pos_lbp_whole_pounds.sql` | the first post-baseline module migration: `record_sale`, `amend_sale_tip` and `day_expected` round every LBP native amount to whole pounds (`create or replace` keeps the grants) |
| `20261227000001_acorn_pos_lbp_cash_step.sql` | `acorn_pos_settings.lbp_cash_step` (default 1); `record_sale` and `amend_sale_tip` record each LBP leg to the nearest multiple of it. Past rows are not restated |

Order matters: file 1's helpers precede the tables whose backfills call them; file 3's
triggers reference file 2's functions. A live database applies the three in one push
(`supabase db push`), so the window between the backfill and the trigger is closed by
database-before-app.

## The 22 functions

Helpers: `acorn_pos_time_zone`, `acorn_pos_local_date`, `acorn_pos_day_end`,
`acorn_pos_business_date`, `acorn_pos_stamp_business_date` (trigger),
`acorn_pos_sale_replay_verdict`.
Money: `record_sale`, `checkout_tab`, `pay_tab_items`, `sync_tab`, `reopen_tab`,
`amend_sale_tip`, `amend_sale_date`.
Day close: `day_expected`, `close_day`, `amend_day_close`, `mark_day_close_stale`
(trigger). Tabs: `clamp_tab_item_delivered` (trigger).
Reads: `list_pos_sales`, `list_quick_sales`, `sales_revenue_cogs`, `top_products_by_revenue`.

All are `revoke all … from public, anon, authenticated; grant execute … to
service_role`: the browser can call nothing; the host's server (secret key) calls
everything. The nine tables and two sequences get the same treatment — DML granted to
`service_role` explicitly, revoked from `anon` and `authenticated` — because Supabase's
default privileges cannot be relied on in either direction: current Postgres images give
`service_role` no DML on a table created by `postgres` (the first local run of DoubleJ hit
`permission denied for table profiles`), and older images gave the browser roles full DML.
RLS with zero policies stays on as the second lock. Supabase grants EXECUTE to public on a new function by default — a host
adding a function must add the pair (the `alter default privileges` line is only a
backstop for the migration role).

## The business day

`acorn_pos_settings` holds `time_zone`, `business_day_mode`, `open_business_date` and `lbp_cash_step`.
`sales.business_date`, `tabs.business_date` and `ledger_entries.business_date` are
stamped once at insert and never re-derived (adding a close later must not move a sale
between days — the same attestation principle as `day_closes.expected_*`).

`acorn_pos_business_date(p_at)`:
1. calendar mode: the local calendar date of `p_at`.
2. explicit mode: the open day if it precedes `p_at`'s local date (trade past midnight, a
   forgotten close); else the earliest close of an earlier day **with activity** whose
   `closed_at > p_at` (the late drain: a 00:30 sale recorded after the 01:00 close); else
   the local date.

The stamp trigger (`before insert` on `sales` and `tabs`) fills a null `business_date`
and, in explicit mode, sets `open_business_date` when nothing is open and the day has no
close yet. A writer that sets `business_date` itself (a backdated sale) opens nothing.
`record_sale` and `close_day` lock the settings row at entry, and `reopen_tab`,
`amend_sale_tip` and `amend_sale_date` lock it after their own row lock (tab or sale first,
then settings — the one order every path uses), so no ledger writer can land between a
close's expected read and its insert; before round 2 those three could, and the stale
trigger fired before the close row existed and flagged nothing. `close_day` clears the open day when it closes it; `amend_day_close`
stamps `amended_at` and leaves `closed_at` (rule 2 keys on it).

## Verdicts the functions raise

`SALE_SUPERSEDED` (`record_sale` replay of a reopened sale; `amend_sale_tip` on one),
`TAB_CHANGED` (a checkout whose distinct line ids, quantities, products or — where the tab
holds one — unit prices no longer match the tab), `TAB_VOID` and `TAB_EMPTY`
(`checkout_tab`), `LBP_RATE_REQUIRED` (`record_sale`: an LBP sale needs a rate or its
native amount, or `day_expected` would drop it from both currencies), `Paying a
non-positive quantity.` / `Paying more than is on the tab.` (`pay_tab_items`),
`ACORN_POS_SETTINGS_MISSING`, `Cannot close a future date`, `Close <day> first …`,
`Resolve N open tab(s) …`. The TypeScript services map the first four to 409; a host
calling the functions directly gets the same answers, which is the point — the module's
zod schemas refuse most of these earlier, the SQL refuses them for everyone.

## Deltas a Mallool reader will notice (for the Stage 3 diff and golden replay)

- `close_day` refuses a future date; in explicit mode refuses when an earlier day is
  still open; its open-tab guard keys on `tabs.business_date`.
- `amend_day_close` stamps `amended_at` instead of bumping `closed_at`.
- The settings-row lock in `record_sale` and `close_day`; both raise
  `ACORN_POS_SETTINGS_MISSING` without the row.
- `list_quick_sales` filters `channel = 'quick'` instead of the tabs anti-join (which
  mis-filed earlier split payments as quick sales); both list functions return
  `business_date` (and `list_pos_sales` `channel`, plus a `p_business_date` filter).
- `record_sale` has no handover, inventory or cost-class branch; `reopen_tab` posts no
  compensating movements; `sale_lines`/`tab_items` keep `product_id` nullable + `label`.
- Offline tab checkouts carry their tap instant (`occurredAt`), so a drain crossing
  midnight files the sale on the day it was rung.
- The cashier re-count window is 12 hours from the close or last amendment
  (`canCashierRecount`), not the same calendar date.
- Mallool's `channel = 'external' where order_id is not null` is the first line of its
  adoption migration; the baseline cannot express it.

## Proofs

`scripts/db-proofs.sh` (Docker only): runs the Supabase Postgres 17 image, applies the
three files from empty, applies them again, then each `supabase/proofs/NN_*.sql` inside
`begin … rollback` with `_fixtures.sql` prepended. Not in `npm test`; run before every
commit that touches SQL and record the result in the commit message.

| # | Proves |
|---|---|
| 01 | the shape after two applies: 22 functions, one overload each; RLS on nine tables, zero policies; the four triggers |
| 02 | `anon`/`authenticated` cannot execute any of the 22 functions (enumerated by name through `has_function_privilege`) or read a row; `service_role` can; the default-ACL backstop exists |
| 03 | idempotent replay: one row, one revenue row, the id returned; ledger rows copy the sale's date |
| 04 | checkout → reopen → the same id raises `SALE_SUPERSEDED`; the verdict function; the tab stays open |
| 05 | `TAB_CHANGED` on a stale, re-quantified or id-less line set; the live set passes |
| 06 | the split-payment retry guard, over-draw refusal, close on the last split, the reopen rebuild |
| 07 | `close_day` guards in both modes; closing the open day clears it |
| 08 | per-currency variance, the rate rule, the note rule, the variance row's date and instant |
| 09 | two amends → one variance row; `closed_at` kept, `amended_at` set, flags cleared |
| 10 | the stale trigger: a late sale, a date move across two closed days, a reopen; never `cash_variance` |
| 11 | calendar mode with both DST transitions against the tz database; the state never written; the missing row raises |
| 12 | every explicit-mode case of the design, plus the gap-day case the proofs found |
| 13 | channel filters and the channel-agnostic aggregate |
| 14 | convergence from Mallool's column set with rows near midnight: local dates, never `current_date` |
| 15 | LBP amounts are whole pounds for every writer (tip at a non-round rate, a host-sent fraction, an amended tip) and on read for rows written before the rounding |
| 16 | the LBP cash step: the default changes nothing; at 1,000 the sale, the tip, an amended tip and a rate-only sale round, USD does not move, past rows stand, and a count in notes closes without a note |
| 90–93 | round 2 (reviewer B): double-charge, lost-sale, wrong-day and stale-close scenario batteries — retries after reopens, a checkout straddling a close, the six-writer stale census, repeated amends |
| 95 | round 2 regressions: every finding R2-2 … R2-9 asserting the fixed behaviour |
| 96 | round 2: `anon` and `authenticated` made to actually run 19 functions and DML on all nine tables with rows present — zero leaks; both roles keep Supabase's default DML grants, so RLS-with-zero-policies is the only lock and the proof also fails if any table loses it |
| 97 | round 2: the three files applied a THIRD time over live data (an open explicit day, a stale close, an open tab) — row counts, content hashes, state, function and trigger counts unchanged |

**Proof 15 — the sale/close race**, run by hand on 2026-09-08: session A held the
settings-row lock inside `record_sale` (`pg_sleep 6`); session B's `close_day` waited on
`Lock / transactionid` (visible in `pg_stat_activity`); after A committed, B's close read
expected = 5 including A's sale, variance 0, not stale. In the opposite order the sale
waits, is stamped on the closed day by rule 2, and stale-flags the close.

**R2-1 — the three writers versus `close_day`**, run by hand on 2026-09-09 after the fix:
session A held `amend_sale_tip` open in a transaction (the settings lock taken after the
sale row); session B's `close_day` waited on `Lock / transactionid`; after A committed, B's
close read expected including the tip, variance 0, not stale. Before the fix the same
sequence closed the day on the old total with `stale_at` null.

**Two DST facts** (from the tz database, not the plan's sketch): Lebanon's DST ends
2026-10-25 00:00 EEST, clocks fall back to 23:00 EET, so `2026-10-24T21:30Z` is 23:30
local on 10-24 and the day's true start is `22:00Z`; spring: `2026-03-28T22:30Z` is 01:30
local on 03-29.

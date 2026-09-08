# Per-item delivery tracking on a tab

> **Status:** Built 2026-08-25, hardened through three review rounds to 2026-08-29.
> On `feature/tab-delivery`, dev only — not merged, not on prod.

## Context

A tab recorded what was ordered and owed, nothing about what actually reached the table.
On a busy service a line gets missed and nobody notices until the customer asks. The goal
is **forget-prevention**, with enough visibility to serve a second pair of hands *looking at
the same till*.

> **Not a second writing device.** `sync_tab` replaces the whole item set from whichever
> device syncs, and `hydrateTabs` skips dirty tabs — so a runner marking plates served on a
> phone would push that phone's stale snapshot over the till's, deleting anything added
> since. Marking delivery routes through `mutate`, which flips the tab dirty, so it turns a
> read-only observer into an authoritative writer. The project's resolved model is one
> device, one seller (`assessment-2026-07-14` §11.1); this feature does not change that,
> and a genuine second device would need real multi-writer sync first.

Decisions taken 2026-08-25: per-unit rather than per-line (`2 of 3` can be out with one to
follow); warn at checkout but never block; make per-line marking cheap *and* offer a
mark-all, since which one gets used in practice was unknown.

## Why a count, and why it lives on the client

`delivered_qty` is a **count, not a timestamp**: per-unit tracking means a half-delivered
line has no single moment to record.

It lives in `LocalTabItem` and travels in the sync payload because **`sync_tab` replaces
the whole item set** from the client on every sync. A column the client does not send back
is wiped — silently, on every sync, with nothing in the logs. Everything else follows from
that: marking works offline for free, and `tab_items` survive checkout so the record
persists at no extra cost.

## The rule that is easy to get wrong

When a line's `qty` falls, `delivered_qty` must follow — **by two different rules**, and
mixing them up is invisible:

| Cause | Rule | Why |
|---|---|---|
| Payment (`pay_tab_items`, `drawQty`) | **subtract** | They paid for what they *got*. Pay for 2 of 3 with 2 served and the remaining one is NOT served. |
| Manual qty edit (`applyQtyChange`) | **clamp** | Cancelling one of three leaves the two already carried out still carried out. |

Clamping on the payment path marks an unserved item as delivered — precisely the miss this
feature exists to catch. This is why the `clamp_tab_item_delivered` trigger **cannot** be
the whole answer: it is a floor against `delivered > qty` for every writer, but the payment
path must subtract before it runs.

## No `delivered_qty <= qty` constraint

Deliberate. `sync_tab` rewrites the item set from client input, so a hard bound would let
one bad value make a tab **permanently unsyncable**, with no way to fix it from the device.
The trigger clamps on the way in instead, so an inconsistency self-heals rather than
wedging the tab. (`sync_tab` also has an inline `least(greatest(...))` predating the
trigger. It is now inert — the BEFORE trigger assigns the final value either way — and is
left in place rather than recreating a working function to delete dead code.)

## Reopened tabs

`reopen_tab` rebuilds a split-paid tab's items from `sale_lines` and carries
`delivered_qty = sale_lines.qty`, i.e. restored units come back **served**. They were paid
for, which is the same assumption `pay_tab_items` makes when it subtracts on the way out.
The true per-unit state is not recoverable; defaulting to 0 would put a false "N waiting"
badge on every reopened tab for food already eaten, which erodes trust in the badge itself.

## Lessons from the review rounds

- **Never rebuild a live function from a partial read.** `pay_tab_items` was recreated
  after viewing it through `sed -n '30,60p'` of the extracted body — a window that starts
  *below* the retry guard on line 16. The guard was silently dropped, and a re-tapped split
  payment would have decremented the tab twice. `supabase/schema.sql` was NOT at fault: it
  carried the guard correctly. Rebuild from `pg_get_functiondef` against the live database,
  read the whole thing, and diff before and after.
- **A pure-function unit test can pass straight through a server bug.** The
  "SUBTRACTS on payment" test exercised only the local helper; `pay_tab_items` had the
  opposite behaviour for days.
- **Dev-vs-prod cannot be inferred from the hostname.** The service worker now takes a
  build-time flag (`/sw.js?dev=1`), because a hostname heuristic both missed the LAN
  address a phone uses and matched a real deployment served over the shop's own network.

## Not in scope

Quick sale (handed over immediately). A `preparing` state between ordered and served
(that's a kitchen-ticket feature). The bill view at `/pos/tables/[id]` — see below.

## The manifest `id` looks wrong on purpose

`id` is `/pos/tables` while `start_url` is `/pos`. JSON takes no comments, so it is recorded
here: Chromium derives an installed app's identity from `start_url` when `id` is absent, so
every till that installed the PWA before this change has an implicit id of `/pos/tables`.
Pinning `id` there is what keeps those installs pointing at the same app. "Fixing" the
apparent inconsistency by setting `id` to `/pos` would orphan every existing install into a
duplicate home-screen entry. `scope` is stated explicitly for the same reason — it would
otherwise be derived from `start_url` and silently narrow.

## Known gap

`/pos/tables/[id]` (the server-backed bill view, reachable from history) has no delivery
UI, and it *can* check a tab out. History only links it for closed tabs, so reaching it for
an open one means typing the URL — narrow, but a real asymmetry between the two surfaces
that can close a tab.

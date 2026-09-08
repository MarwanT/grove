# POS tabs — the invariants (2026-09-01)

Fifteen review rounds kept finding majors in the same four places. Round 16 refactored those
places so the recurring classes are closed *by construction*; this document is the contract
that keeps them closed. If a change would break a rule here, the rule wins until this
document is deliberately revised.

## 1. Validity has ONE source: `syncTabSchema`

`tabValidity(t)` (`lib/features/pos/offline/tabSync.ts`) parses the **actual payload**
(`buildPayload(t)`) with the **actual schema** and translates the zod issues for a cashier.
Its consumers are the ENTRY surfaces — the board's checkout keyboard and the split-move
screen. The DRAIN's refusal is `buildSendable` (same file): the SAME schema parsed over
the same payload, additionally shedding void-tab lines and truncating to the line cap
before the parse — one validity source, two doors. The pay/checkout POSTs use the same
rule via `buildPayInput`/`buildCheckoutInput` (`app/(pos)/pos/tables/payment.ts`),
dry-running their own schemas.

**Never** write an imperative copy of a schema bound (`payloadProblem` was that copy; six
rounds each found a field it missed). To add a bound, add it to the schema — every layer
enforces it automatically, keyboard included.

## 2. The store cannot hold poison

`sanitizeItem()` runs on every path that constructs a `LocalTabItem` from data the store
does not own (the network payload, a catalog row, a form). Counts go through `num()`, a
non-finite price becomes null (negatives pass through — visible beats normalised). The 50-
odd `num()` read sites are belt, not load-bearing. A new constructor **must** call it.

Every write stamps `updatedAt` (the store's two writers — gated `editOpen` and raw
`write` — do this for you) except FOUR deliberate non-stamping writers, none of which is
a user edit: `patchSync` and `patchAttempt` (sync/attempt metadata — which is why the
reconcile's compare-and-swap records `{updatedAt, sync}` and why the attempt lock must be
enforced everywhere the CAS is blind: the drain, the adopt, the sync RESPONSE path), and
the two `by_sync` cursor sweeps `resetSyncingOrphans` and `retryFailedTabs` (they move
rows between sync states that are never `clean`, so the CAS can never adopt over them).
The CAS keys on its **snapshot**, not on row presence:
in-marks-but-deleted means a deletion won mid-flight; absent-from-both means new.

## 3. One meaning per sale-id field

| Field | Meaning | Written by |
|---|---|---|
| `checkout.saleId` | the sale this checkout mints (idempotency key for its retries) | `checkoutLocal`, fresh every time — and only onto an OPEN tab (close-once) |
| `LocalTab.saleId` | the last **server-confirmed** sale (a split payment's) | synced/adopt paths; `settleTab` **only when emptied** |
| `paymentAttempt.saleId` | the in-flight split payment's key — **durable**, on the tab row | `beginAttempt`, one per tab; cleared by the mirror or by a Resolve probe |
| `mirroredSaleIds` | receipt of mirrors already applied to this row — the mirror's at-most-once token | `applyPaidLines`, in the SAME transaction as settle + attempt-clear; the adopt carries it like the attempt |

The round-15 no-sale-recorded major was these meanings sharing one field —
`checkoutLocal` must **never** derive its id from the tab. The round-16 majors were the
split key living in a React ref: reload lost it, a which-fields-changed effect reset it,
and no heuristic can know whether an unanswered charge committed. There is no ref any
more — see §7.

## 4. The sync-status × tab-status matrix — every failed state has ONE exit

| | `open` | `closed` | `void` |
|---|---|---|---|
| `failed` | message on its own board card; any edit re-queues; banner Retry re-queues | **Needs-attention strip** → `reopenLocal` (safe: a failed close never reached the ledger); its own "needs attention" banner line | **transient only** (schema-skew 4xx; auth 4xxs classify as RETRY and never park here) — banner Retry re-queues it. A *validity* refusal cannot persist: `buildSendable` sheds a cancelled tab's unsendable lines and truncates past the line cap (no sale ⇒ no money meaning) |

`retryFailedTabs` re-queues open and void rows and **skips closed** — the strip owns
those, and `failedExit(t)` is the ONE predicate every consumer folds (`countFailedByExit`
for the banner's counts, `retryFailedTabs`' skip, the board strip's filter — round 23 M6
found it living as three inline copies), so a banner can never count rows its own button
refuses to act on. Adding a new state or exit means updating the predicate and this
table first.

## 5. One payment flow

`runPayFlow` (`payment.ts`, pure, tested) owns the sequencing both surfaces share: validate
→ `beginAttempt` (durable) → POST → `markAttemptCommitted` → **mirror inside the busy
span** (which clears the attempt in its own transaction). `runResolveFlow` settles an
ambiguous attempt with the read-only probe. `usePayment` binds both and exposes
`unresolved`; `PaymentFields` renders the fields. Surfaces decide only what happens
*after* a payment. **Never** hand-roll payment state in a component again — that
duplication produced the round-14/15 money majors, and the ref-based key produced round
16's.

## 6. Server answers the client depends on

- `payTabItems` returns `tabClosed` (a post-RPC read that **degrades, never throws** — the
  sale is already committed).
- The sync route's `closed` short-circuit returns the closing `sale_id`, so a resend of an
  emptied tab is recognised as our own payment (`resolveClosedOutcome`), not a conflict.

## 7. The payment attempt — a LOCK on the row, with birth and death rules

`PaymentAttempt` lives ON the tab row (schemaless — no DB version bump), **one per tab,
born only on an OPEN tab** (`beginAttempt` refuses otherwise). While one exists, **the
payment machinery owns the row**:

- **no push** — the drain's dirty loop skips any attempt tab, and the RESPONSE of a send
  already on the wire when the attempt was born concludes nothing:
  `markSyncedIfUnchanged` and `markClosedElsewhere` return the row to dirty instead of
  blessing a pre-payment payload (clean) or minting closed+pending (the first push after
  resolution then carries post-mirror truth, healing whatever the raced `sync_tab`
  replace left server-side);
- **no pull** — `hydrateTabs`' adopt skips it too (whether a payload was read before or
  after the charge committed is unknowable client-side, so adopting can double-apply OR
  revert the payment — the freeze keeps the local row pre-payment, and the mirror's delta
  lands exactly once); the ghost-prune spares it;
- **no user edit at all** — every edit answers ONE gate, on BOTH mutator surfaces,
  because `notify()` is per-window and a React guard cannot see another window's (or a
  mount-stale copy of this window's) attempt:
  - STORE mutators: `editGate`, enforced centrally by `editOpen`; `moveItems` gates
    BOTH its rows; `checkoutLocal`/`cancelTab` source the same predicate.
  - SERVER-API mutators (round 23 M1 — the enumeration's third missed surface): the
    bill view's `attemptGate` (`app/(pos)/pos/tables/attemptGate.ts`) does a FRESH
    `getLocal` at tap time with the fail-closed 8s race. THE CENSUS, closed at eight
    of eight, all in TabDetailClient: addItem, setQty (both branches), removeItem,
    cancelTab, confirmCheckout (which also reads `sync` from the gate's returned
    row), ReopenButton, TabNameEditor. A ninth server-mutator surface MUST route
    through `attemptGate` — this list is the contract.
  Surfaces voice the refusal with the one shared sentence (`ATTEMPT_EDIT_MSG`) and
  never navigate away on a decline. Round 19 M2 was a mutator answering privately:
  `moveItems` let paid-but-unmirrored quantities walk to another billable tab and be
  charged twice; round 23 M1 was the same disease on the server-API surface.

The full matrix (`status × attempt`), every cell with its exit:

| | `none` | `pending` | `committed` |
|---|---|---|---|
| **open** | normal | ALL edits refused (the one gate); frozen both directions; close/cancel/begin declined; **exit: Resolve** | ALL edits refused; frozen; **exit: the custodian's replay** (each drain pass + the boot nudge; Resolve also works) |
| **closed** | bill / strip | **unrepresentable** (legacy rows: custodian auto-probe) | **unrepresentable** (legacy: custodian replay → `row-closed` → cleared) |
| **void** | history | **unrepresentable** (legacy: custodian auto-probe) | **unrepresentable** (legacy: custodian replay) |

**The custodian** runs in every drain pass right after the syncing-orphan reset —
and crucially BEFORE the offline bail, because the
committed-mirror replay is local-only and is the committed cell's exit even with no
network (only the legacy-pending probe checks connectivity). It sweeps ALL attempt tabs
regardless of sync state — the replay must never sit inside the dirty queue (a committed
attempt on a clean tab is the commonest deferred case). It never charges: "boot never
auto-charges" holds because a probe is a question.

**The mirror is at-most-once, keyed on a RECEIPT** (`mirroredSaleIds`, kept for the
row's LIFETIME — never evicted: a receipt may be forgotten only when no caller can
still present its saleId, and one stalled fetch outlives any bound, so the row's own
death is the only safe forgetting point — deletion drops row and receipts together and
a later mirror gets `row-missing`, no draw): `applyPaidLines` refuses a saleId it has
already applied (`'already-applied'`, no writes — `runPayFlow` maps it to plain
success) and otherwise settles **whether or not an attempt matches**. Attempt-absence must never gate the settle: a cross-window Resolve
can legitimately clear an attempt whose slow in-flight POST later lands, and that late
mirror still applying IS the healing (round 20's stress-test refutation R1). Settle,
attempt-clear and receipt are one transaction, so receipt-present and
matching-attempt-present are mutually exclusive states.

**Ambiguity's birth rule** (`runPayFlow`): no attempt is minted while `isOnline()` is
false — a request that provably never left the device cannot be ambiguous.

**Ambiguity's death rule** (`runResolveFlow` + the custodian): a probe's "not recorded"
may only clear an attempt older than `RESOLVE_GRACE_MS` (30s) — Cloudflare Workers keep
executing after a client disconnect, so the original POST can commit after a fast probe.
Younger → `'too-early'`, try again shortly. A "recorded" answer is actionable at any age.

Failure partition, exactly as coded (`status >= 400 && status < 500` clears): a true 4xx
clears the attempt — the server said no. EVERYTHING else that reached the server without
a parseable verdict is ambiguous and stays pending — a 5xx, no answer, and the unreadable
2xx body (the charge committed; only the response died). A mirror failure leaves the
attempt committed for the custodian. Server-side, `checkout_tab` revalidates its line set
inside its lock (TAB_CHANGED → 409 → re-price), so a checkout can never book lines a
concurrent payment already took. The
already-recorded short-circuit (`alreadyRecorded`) lives in `payTabItems` (the service's
pre-check) backed by the RPC's own in-lock guard — NOT in the HTTP route, which is a
thin authedRoute wrapper — so even a blind re-tap cannot double-charge; the probe
(`GET /api/tabs/[id]/payments/[saleId]`) is the side-effect-free question the Resolve
flow is built on.

**The replay verdict is `record_sale`'s** — the one function both money paths share: a
replayed id whose prior sale is LIVE returns idempotently (nothing re-posted); one
superseded by `reopen_tab` raises `SALE_SUPERSEDED` → 409 on both `checkout_tab` and
`pay_tab_items` (`pay_tab_items`' pre-check filters `superseded_at` and falls through
to the verdict; `checkout_tab` needs no filter — `reopen_tab` clears `tabs.sale_id` in
the same statement that reopens, so its idempotent pre-check can never return a
superseded id).
The stale retry loses to the reopen — newer human intent — and a drained checkout retry
parks at failed-on-closed, whose Reopen-to-fix exit mints a fresh id. Accepted caveat:
the retry's `sync_tab` whole-set replace can overwrite server-side edits made after the
reopen and before the 409 lands — documented dirty-wins semantics; the 409 exit bounds
the damage, and the pre-fix alternative (a tab closed against a gutted sale) lost money
silently.

## 8. The walk-in sales outbox inherits these rules

The quick-sale queue (`lib/features/pos/offline/outbox.ts` + `sync.ts`) is the tabs
queue's older sibling; round 21 found it had never inherited the invariants above.
Which § rules govern it, and how:

- **§1 (validity has one source), applied at entry**: `enqueueSale` dry-runs
  `recordSaleSchema` over the exact payload it would store and refuses with a named
  message (`translateSaleIssue`, sharing the rate/tip sentences with the tabs
  translators) — a payload the server would 400 is never stored, never flashed as
  recorded. The stored payload is the parsed output with the id re-stamped: the
  idempotency key must survive the parse, or a retry lets the server mint a fresh id.
- **The failure partition (§7's analog), split across BOTH halves**: `recordSale`
  names deterministic verdicts (FK-gone → 409, constraint/cast → 400,
  P0001+SALE_SUPERSEDED → 409) and keeps genuine transients 500; the drain's fail
  branch poisons-and-SKIPS (a bad row must never starve the FIFO queue) while its
  retry branch breaks-and-backs-off (when the server is down, hammering helps
  nobody). Three tests pin the three links — mapping, classify, drain — and no
  single test spans the chain.
- **§4 (every failed state has an exit that works)**: the failed banner is an
  attention pointer, not a dead Retry; the POS needs-attention strip shows each
  failed sale's lines (`lineNames`, captured at enqueue because a deleted product's
  name is unrecoverable later), total, and `last_error`, with per-row Retry (the
  hatch for infra-shaped poisons) and confirmed Discard (`discardFailed` — failed
  rows only; pending is live money).
- **The round-11 lock order**: `getDB()` resolves BEFORE the cross-window drain
  lock (pinned, at last).
- **Accepted blind spot, by design**: `deleteProduct` cannot see sales queued in a
  device's IndexedDB, so a product referenced only there can be deleted; the 409
  verdict + the strip own the aftermath. The server cannot know what devices hold.

## 9. The orders/handover path inherits these rules

The third money path (demand orders → `record_sale`'s handover branch), swept in
round 22, inherited in round 23. Which rules govern it, and how:

- **The revert path tests its own precondition**: `record_sale`'s posted-nothing
  self-delete keys on posted QUANTITY, so it fires only for the all-clamped race
  where nothing was written. A fully-COMPED handover (real qty at $0) POSTS —
  $0 sale with true COGS, stock drawn, `fulfilled_qty` set, order delivered
  ("the system should accept a $0 sale, meaning a 100% discount" — user decision
  2026-09-04). Residual, accepted (round 23 m4): a comp on an already-CLOSED day
  stales nothing — no ledger row means the stale trigger never fires, so /stats
  counts and COGS shift under a counted close unmarked; day_expected alone is
  untouched. A comp posts no ledger row (no money moved — the drawer is
  unaffected) and honestly depresses /stats margin: revenue 0, COGS real is the
  accounting truth of a giveaway.
- **The server owns the lifecycle** (the round-19 mechanism — render guards
  cannot see another device): `update_order_lifecycle` locks the orders row —
  the same first lock `record_sale`'s handover takes, one orders→order_items
  order — and enforces cancel-needs-not-delivered, deliver-needs-not-cancelled,
  undo-delivery-needs-nothing-fulfilled. Un-cancel is precondition-free ON
  PURPOSE: the healing path for any legacy delivered+cancelled anomaly.
  Accepted outcome: a PARTIAL handover then Cancel succeeds — the remainder is
  cancelled, the fulfilled lines and their sale stay booked.
- **Verdicts after the replay return**: `record_sale` raises ORDER_NOT_FOUND /
  ORDER_CANCELLED only AFTER its idempotent-replay verdict — same id ⇒ same
  answer, even when the order was cancelled between a committed handover and
  its lost-response retry.
- **§4 exits + verdict honesty**: `unmark_order_items_missing` is the write-off's
  decrement mirror (floor-clamped at 0); mark and unmark return rows-MATCHED and
  the service refuses a shortfall ("this order changed — reload") — a stale
  re-minted line id can never no-op as success. The whole-order write-off
  confirms first. `delete_demand_order` re-checks sales under the row lock (the
  two-transaction check-then-act could orphan a handover into POS history).
- **§1 at the form boundary**: both demand forms dry-run the real schema and
  translate refusals (`translateDemandIssue`); `demandLine` shares `PRICE_MAX`.
- **Deliberately NOT server-guarded**: mark/unmark/replace_order_items on a
  cancelled or delivered order (bookkeeping, no money — UI-gated). Order LINES,
  unlike queued device sales, are server-visible rows: `order_items.product_id`
  is `on delete restrict`, so `deleteProduct` is blocked (409 → archive) — §8's
  device-queue blind spot does NOT extend to them (round 23 M4 corrected the
  earlier claim that it did).
- **The delivered guard (round 23 M3)**: `record_sale`'s handover branch refuses
  BOTH a cancelled and a delivered order (ORDER_CANCELLED / ORDER_DELIVERED,
  raised after the replay return) — a stale device can neither hand over a
  cancelled order nor post stock+revenue over another device's
  "Mark delivered (no stock)" decision.

## Testing rules that came out of the rounds

- Bite-check every regression test by reverting its fix; a green test is not evidence until
  it has been seen red.
- A test's input must be producible by the real caller (the round-15 `ownPaymentEmptied`
  test passed on a saleId the route could not return).
- A harness must not decide the thing under test (the first write-banner test set the
  banner itself and passed against the bug it was written for).

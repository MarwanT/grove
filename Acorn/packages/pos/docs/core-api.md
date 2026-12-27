# The core API (integration levels L3 and L4)

What a host with its own UI calls. Everything here is framework-free (`core`) or
server-only (`server`, `api`); the components in `react` are a client of the same surface.

## `@acorn/pos/core/config`
`AcornPosConfig`, `ClientConfig`, `CurrencyConfig`, `BusinessDayMode`, `RolesSource`,
`CostPort`-adjacent `StockPort`, `getClientConfig()` / `setClientConfig()` (the provider
sets it; `core/offline/db.ts` reads `brand.idbName` at open), `hasSecondaryCurrency()`.

## `@acorn/pos/core/calendar`
`createBusinessCalendar(timeZone)` → `{ today, dayOf, dayStartIso, weekStartDay,
weekStartIso, middayUtcIso, formatDate, formatLongDate, formatSaleDate, formatSaleTime,
formatWeekRange }`. The server has one on `getAcornPos().calendar`; the client on
`useAcornPos().calendar`.

## `@acorn/pos/core/money`
`toUsd`, `PRICE_MAX`, `formatUSD`, `formatUSDFine`, `formatLbp(n, label)`,
`lbpDue(totalUsd, tipUsd, rate, cashStep)`.

## `@acorn/pos/core/products`
`createProduct`, `updateProduct`, `deleteProduct`, `listProducts`, `getProduct`, the zod
schemas, `CostPort` / `CostContext`, `zeroCostPort`, `columnCostPort(column)`.

## `@acorn/pos/core/menu`
`listMenuSections`, the section schemas.

## `@acorn/pos/core/ledger`
`recordSale(sb, input, ports)` (idempotent on the client-minted id; maps the server's
verdicts to 400/409/500), `currentBusinessDate(sb)`, `listPosSales(sb, since?, limit?,
businessDate?)`, `listQuickSales`, `salesRevenueAndCogs`, `topProductsByRevenue`,
`dayExpected`, `closeDay(sb, input, closedBy)`, `amendDayClose(sb, id, input, amendedBy)`,
`reviewDayClose`, `listDayCloses`, `getDayClose`, `getDayCloseById`; the pure day-close
rules `computeVariance`, `needsRate`, `requiresNote`, `isBalanced`,
`canCashierRecount(close, now, windowHours = 12)`.

## `@acorn/pos/core/tabs`
`listOpenTabs`, `listClosedTabs`, `getTab`, `openTab`, `updateTab`, `addOrIncrementItem`,
`updateItem`, `removeItem`, `checkoutTab(sb, tabId, input, ports)`,
`payTabItems(sb, tabId, input, ports)`, the reopen and probe services; `totals`,
`delivery`, `serverTab` (the validated `GET /api/tabs` shape).

## `@acorn/pos/core/offline` — the engine
The IndexedDB store (`db`, `tabsStore`, `outbox`), the two queues (`sync` for quick
sales, `tabSync` for tabs), `createDrainEngine`, the cross-window `lock`, `net`, the
conflict rules and the issue translators. `tabValidity` / `buildSendable` are the one
validity source; `beginAttempt` / `applyPaidLines` the payment attempt. See
`docs/invariants.md` before touching any of it.

## `@acorn/pos/core/flows`
`runPayFlow`, `runResolveFlow` (the one payment flow), `dbError` (`windowLockMessage`),
`oversell`, `menuGroups`, `writeBatch`.

## `@acorn/pos/core/client` — the API facade
`api.tabs.*`, `api.sales.*`, `api.dayCloses.*`, `api.menuSections.*`, `api.products.*`;
`ApiResult<T>` (`gate` set when the device refused). **`api.tabs.update / addItem /
updateItem / removeItem / checkout / reopen` run the attempt gate** (`GATED_TAB_MUTATORS`);
`list / open / payItems / payProbe` do not (`UNGATED_TAB_CALLS`, each with its reason).
`attemptGate(tabId)` itself, `GATE_FAIL_CLOSED_MSG`, `UNSYNCED_LOCAL_MSG`. The request
helpers `reqJson`, `getJson`, `postJson`, `patchJson`, `deleteJson` are exported so a host
composes its own endpoints on them — `export const api = { ...acornApi, receipts: { … } }` —
and never copies the rule that an absent `status` means the request never reached the
server (the offline classification reads it).

## `@acorn/pos/core/auth`
`fetchUserRole(sb, userId, source?)`, `isTransientAuthError`.

## `@acorn/pos/server`
`configureAcornPos(config)` → `ResolvedAcornPos` (adds `calendar`, `clientConfig`),
`getAcornPos()`, `createServerSupabaseClient()` (cookie session), `createAdminClient()`
(secret key; every data read and write), `requireSession()`, `currentRole()`,
`requireRole(role)`, `requireOwner()`, `authedRoute(schema, handler, { role? })` —
the handler receives `{ request, supabase, user, body, params, role, ports }` (`role()` is a
lazy lookup; call it only on the routes that gate in the handler).

## `@acorn/pos/api/*`
One module per route with `GET`/`POST`/`PATCH`/`DELETE` exports (see `ROUTE_MANIFEST`).
Owner-only: `menu-sections/*`, `products/*`, `sales/date`; in-handler gates:
`day-closes/by-id` (review is owner-only; a cashier may re-count within 12 hours).

## `@acorn/pos/react` (L1–L2 only)
`AcornPosProviders`, `useAcornPos`, `useOutbox`, `useTabSync`, `PosHome`, `PosClient`,
`MenuPicker`, `TablesBoard`, `TabDetailClient`, `PaymentFields`, `usePayment`,
`DayCloseForm`, `RecountForm`, `SaleDateEditor`, `MenuSectionList`, `ProductForm`,
`SyncPill`, `usePosBack`, `menuPalette`, `cn`.

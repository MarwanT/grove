# Auth — password reset & role-based access control

> **Status:** Part 1 **shipped 2026-08-06**; Part 2 proposed. Two pieces of work: a
> **self-service password reset** (built, deployed, verified end to end) and **RBAC**
> (the gate that must close before any non-owner account exists — still outstanding).
> Supersedes nothing. One item — open public signup — was found during this
> investigation and fixed immediately; it is recorded below rather than proposed.
>
> Part 1 as shipped: Site URL `https://acorn.mallool.com` (prod) /
> `http://localhost:8888` (dev — moved off 3000 on 2026-08-19, see below), Resend SMTP
> on both projects sending as
> `noreply@mallool.com`, recovery template on the `{{ .TokenHash }}` form. Verified in
> production: a recovery link returns 307 → `/reset-password` with a session cookie,
> replaying it gives `?error=expired_link`, and hostile `next` values are rejected.

## Context

This started with a forgotten password. A reset was sent from the Supabase dashboard;
the emailed link redirected to `localhost` and offered nowhere to set a new password.

The immediate cause turned out to be three stacked breakages rather than one. Looking
into them surfaced a live security hole unrelated to reset, and a second question —
who is allowed to do what — that the POS pivot has quietly made urgent.

### Fixed in passing: public signup was open on production

Both Supabase projects had `disable_signup: false`, and **production also had
`mailer_autoconfirm: true`** — so a signup request returned a usable session with no
email confirmation at all. Combined with the blanket RLS policy (see Part 2), anyone
who knew the project URL and publishable key — both are baked into the client bundle
by design, so both are public — could self-register and then read and write all 25
tables directly from a browser, bypassing every API route.

Confirmed by probing `POST /auth/v1/signup` with a deliberately too-short password:
the response was `weak_password`, not `signup_disabled`. (That probe is worth
remembering — it distinguishes the two states without creating a user.)

**Closed 2026-08-06** on both projects via the Management API
(`PATCH /v1/projects/<ref>/config/auth {"disable_signup": true}`), and re-probed with
a valid password to confirm: both now return `signup_disabled`. Existing logins are
unaffected. New accounts now come from the dashboard (Authentication → Users →
Invite) until an in-app invite path exists.

Reference: prod is `edtgarvbdjxdpielnnhz`, dev is `mptyxtsropymeduogefl`, and the
production app is `https://acorn.mallool.com`.

---

## Part 1 — Password reset

### Why the obvious fix is not enough

| # | Breakage | Effect |
|---|---|---|
| 1 | `site_url = http://localhost:3000` on both projects; `uri_allow_list` empty | `{{ .ConfirmationURL }}` resolves `redirect_to` to the Site URL, so the link points at a dev server |
| 2 | No callback route, and the token dies on arrival | `/auth/v1/verify` returns the session in the URL **fragment**; fragments never reach the server, so `middleware.ts:66` sees no user and redirects to `/login`, discarding it. There is no `/reset-password` page either — `app/(auth)/` holds only `login/` |
| 3 | `smtp_host: None` on both | Supabase's built-in mailer is rate-limited and delivers only to project members. It reached the owner; it will silently not reach anyone else |

The trap is #2. Correcting the Site URL alone — the intuitive fix — still fails,
because the recovery session arrives in a fragment that the Edge middleware cannot
see. The redirect to `/login` then wipes it. Config changes are necessary but not
sufficient; code is required.

### Design: `token_hash` + `verifyOtp`

Use the token-hash flow rather than the default link:

1. The recovery email links to our own app, not to Supabase's verify endpoint:
   `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=recovery&next=/reset-password`
2. `/auth/confirm` is a **route handler** (server-side) that calls
   `supabase.auth.verifyOtp({ type, token_hash })`. Because this runs on the server
   through the SSR client, the session is written as a **cookie**, not a fragment —
   which is precisely what fixes #2. It then redirects to `next`.
3. `/reset-password` is a client page calling `supabase.auth.updateUser({ password })`.
4. `login/page.tsx` gains a "Forgot password?" link calling `resetPasswordForEmail`,
   so staff reset themselves rather than routing through the owner.

**Why not PKCE / `exchangeCodeForSession`.** PKCE stores a code verifier in the
browser that *initiated* the request. A dashboard-initiated reset has no such
browser, so the exchange cannot complete. `verifyOtp` carries no verifier and works
for both dashboard-initiated and self-service resets — one code path for both.

### Changes

| File | Change |
|---|---|
| `app/(auth)/auth/confirm/route.ts` | **New.** `verifyOtp`, then redirect to `next` (validate `next` is a relative path — do not redirect to arbitrary URLs) |
| `app/(auth)/reset-password/page.tsx` | **New.** Password + confirm fields → `updateUser` |
| `app/(auth)/login/page.tsx` | Add "Forgot password?" link + the `resetPasswordForEmail` call |
| `middleware.ts:66` | **Required.** The guard currently exempts only `/login`; `/auth/confirm` must be exempt or the callback is bounced before it can verify |

> A cheaper variant: site the routes at `/login/confirm` and `/login/reset`, which the
> existing `startsWith('/login')` exemption already covers, needing no middleware
> change. Rejected as the default — the one-line exemption is clearer than the naming
> pun — but it is a legitimate fallback if the middleware turns out to be delicate.

**Known and accepted:** a recovery link yields a *full* session, so someone who clicks
one is effectively logged in whether or not they set a new password. That is stock
Supabase behaviour. At three staff it is not worth engineering around; revisit if the
headcount or the threat model changes.

### Config checklist — apply to **both** projects

- **Site URL** — prod: `https://acorn.mallool.com`; dev: `http://localhost:8888`.
  > **Dev port moved 3000 → 8888 on 2026-08-19** (another project took 3000). The dev
  > Site URL and allow-list moved with it: reset and invite emails build their links from
  > the Site URL, so leaving it at 3000 would have sent every dev auth link into the
  > other app. Any future port change has to update the Supabase project too, not just
  > the `dev` script.
- **Redirect allow-list** — currently empty; add `<site>/auth/confirm` and
  `<site>/reset-password` for each. Note the dev *project* is what `next dev` talks
  to, so it legitimately keeps localhost URLs.
- **Recovery template** — switch to `{{ .TokenHash }}` as above. The templates are
  currently all Supabase defaults (`mailer_templates_custom_contents` is all `false`).
- **SMTP** — a domain is available, so use a real provider (Resend is the
  straightforward pick: free tier is ample at this volume, good Supabase docs). Verify
  the domain by DNS, send as something like `noreply@<domain>`, set a sender name.
  Until this is done the flow works only for project members.

Both projects need it. Fixing prod alone leaves dev resets broken and vice versa.

---

## Part 2 — RBAC

### The boundary that matters is the database, not the UI

Auth today is binary: logged in or not. `authedRoute` (`lib/api/handlers.ts`) checks
`if (!user) 401` and nothing further; the middleware guard checks only that a user
exists. There is no `profiles` or `roles` table.

The load-bearing problem is this policy, looped over all 25 tables in
`supabase/schema.sql:1376-1378`:

```sql
create policy "authenticated_full_access" on <table>
  for all using (auth.role() = 'authenticated')
  with check (auth.role() = 'authenticated')
```

`auth.role()` is the **Postgres** role carried in the JWT. It is `'authenticated'` for
every logged-in user — it is not an application role. So the database itself grants
every account full read/write on every table. **Hiding a page in the UI therefore
achieves nothing**: the publishable key and project URL ship in the client bundle, so
anyone with an account can query `ledger_entries` or rewrite prices from devtools.

The schema already says so, in a comment directly above the policy — it names the
trigger and the exact RPCs to lock down:

> Blanket "any authenticated user can do anything" policy. Valid ONLY while the two
> bakers are the only logins (they are the trust boundary — there is no third party to
> defend against). GATE before shipping ANY non-owner login […] the money-writing RPCs
> (`record_sale`, `checkout_tab`, `sync_tab`, `amend_sale_tip`, `amend_sale_date`,
> `pay_tab_items`, `reopen_tab`) are reachable directly from the browser under this
> policy, bypassing the routes' server-side COGS.

That gate is now being reached. The POS pivot means the next account is plausibly a
**cashier** — someone who must ring sales and open tabs, but has no business reading
the ledger, costs, or margins, and must not edit recipes or prices. This is not an
accusation of malice; it is that a cashier sits outside the two-baker trust boundary
the current design assumes.

### Roles

Start with **`owner` | `cashier`**. Khalil is effectively a partner rather than an
employee, so he is an `owner` and no third role is needed yet. Add `baker` only when
someone concretely needs production access without financial access — the same "wait
for a real trigger" discipline that (correctly) deferred this work until now.

### The awkward part: column-level visibility

A cashier needs to read `products` (name, price, to ring a sale) but must not read the
cost columns on those same rows. RLS is **row**-level and cannot express that.

Postgres column grants (`grant select (col, …)`) *can*, but they attach to a **database
role**, and every app user shares the single `authenticated` role. So column grants
cannot vary by application role. That leaves two honest options: expose curated
**views**, or stop serving data to the browser at all.

### Two strategies

**A — Role-aware RLS.** Keep querying from the user's client; replace the blanket
policy with per-role policies across 25 tables, plus views wherever columns must be
hidden. Defence in depth: the database enforces the rules regardless of application
bugs. Cost: substantial, and the view layer is a lasting maintenance burden.

**B — Make the server the only data path.** The browser gets no direct table access at
all; Server Components and API routes read and write with a secret-key client, and
roles are enforced in TypeScript at one choke point. RLS stops being the permission
system and becomes a blunt wall: *nothing* reaches the browser directly.

**Recommendation: B.** The codebase is already shaped for it. Only **four** files
import the browser client, and three are owner-only settings widgets totalling about
eight operations:

- `settings/customers/[id]/SubscriptionLines.tsx` — update / insert / delete
- `settings/customers/[id]/MergeDialog.tsx` — one select
- `settings/additional-costs/AdditionalCostsList.tsx` — update / insert / delete
- `(auth)/login/page.tsx` — auth only, stays as-is

Everything else already reads through `createServerSupabaseClient` in Server
Components or mutates through API routes. Converting those three widgets to API routes
is a contained change, after which the browser client is used *only* for
authentication. B also sits naturally with the "dependencies point inward" rule in
`architecture-modularity-2026-07-15.md`: data access converges on the server rather
than fanning out to the client.

B's real cost is losing the database backstop — a bug in a role check is no longer
caught by RLS. Mitigate by keeping role checks in one place (extend `authedRoute` with
a `requireRole`, rather than scattering `if (role === …)` through routes) and by
leaving RLS enabled and deny-by-default so a mistake fails closed rather than open.

### Work items

1. **`profiles` table** — `id uuid references auth.users primary key`, `role` enum,
   plus a `has_role()` / `is_owner()` SQL helper (`security definer`, `stable`) for any
   policy that still needs it. Backfill both existing users as `owner`.
2. **Secret-key server client** — a new client alongside `lib/supabase-server.ts`.
   Operationally: `SUPABASE_SECRET_KEY` currently lives only in `.env.local`, which is
   read by the Python scripts and is *not* available to the Worker at runtime. It must
   be set as a Worker secret (`wrangler secret put SUPABASE_SECRET_KEY`) and added to
   `.env.production` for local production builds. Never expose it via `NEXT_PUBLIC_*`.
3. **Convert the three browser-side widgets** to API routes.
4. **Replace the blanket policy** with deny-by-default for `authenticated`.
5. **Revoke the RPCs** — `revoke execute … from authenticated` on the seven money
   functions named in the schema comment. Worth reviewing the same way:
   `replace_recipe_parts`, `replace_product_bom`, `create_product`,
   `record_stock_adjustment`, `merge_customers`, `plan_bake` — all mutate state a
   cashier should never touch.
6. **Attribution** — `sales` and `tabs` record no user at all. With a cashier handling
   cash this is how the drawer is reconciled and how "who rang this" is answered. Add
   `created_by`, and surface `orders.taken_by`, which is already set server-side and
   has never been rendered. Cheaper bundled here than as a second pass.
7. **UI gating** — filter the `NAV` array in `components/BottomNav.tsx` by role and
   guard the route groups. Cosmetic relative to the above, but needed for the app to
   make sense to a cashier.
8. **Invites** — the app has no privileged path to the Auth admin API, so accounts come
   from the dashboard. Fine for three people; build an in-app invite only if cashiers
   start turning over.

Steps 4 and 5 are the ones that actually close the hole. Steps 1–3 are the plumbing
that makes them survivable.

> **Backups.** Steps 1, 4, 5 and 6 are migrations. Per `CLAUDE.md`, run
> `cd MalloolApp && ./scripts/backup_prod_db.sh` and confirm a `SUCCESS` line with a
> non-trivial size before each `supabase db push`.

---

## Sequencing

| | Work | Gate |
|---|---|---|
| ~~0~~ | ~~Close public signup~~ | **Done 2026-08-06** |
| ~~1~~ | ~~Password reset, standalone branch~~ | **Done 2026-08-06** — merged to `development`, deployed, SMTP live |
| 2 | RBAC plumbing — `profiles`, secret-key client, widget conversion | — |
| 3 | RBAC enforcement — policy replacement, RPC revoke | **Must land before any cashier account exists** |
| 4 | Attribution on `sales` / `tabs` | Ships with 3 |
| 5 | In-app invites | Only if account churn justifies it |

Password reset goes first because it is genuinely separable, needed regardless of how
roles land, and small. It should be built knowing roles follow — but it does not depend
on them.

Branch from `development` (`95cc930`). The multi-env deploy work renamed
`proxy.ts` → `middleware.ts` and refactored `authedRoute` — the exact two files this
work touches — and is already merged there.

## Open questions

- **Is Khalil an `owner`?** The two-role model assumes yes. If he should not see
  margins, a third role is needed and the policy work grows.
- **What does a cashier see of demand/orders?** Ringing a walk-in sale is clear;
  whether they fulfil pre-orders (and so read customer details) is not.
- **Cash reconciliation** — attribution records who rang a sale, but shift/drawer
  totals are a further feature. Out of scope here; flagging so it is not assumed.
- ~~**Sending domain**~~ — resolved: `mallool.com`, DNS on Cloudflare, verified with
  Resend; the app itself is at `acorn.mallool.com`.

## Addendum — two constraints found while shipping Part 1

- **SMTP gates template editing.** `PATCH /v1/projects/<ref>/config/auth` with
  `mailer_templates_recovery_content` returns **HTTP 400** on the free tier while the
  default email provider is in use ("Email template modification is not available for
  free tier projects using the default email provider"). Custom SMTP itself is fine on
  free. So SMTP must be configured *first* — the ordering is forced, not a preference.
  The failure is quiet: the PATCH 400s, but reading the config back simply shows the
  old template, which looks like nothing happened rather than like an error.
- **Email sends are rate-limited per address** — `POST /auth/v1/recover` returns 429
  `over_email_send_rate_limit` at roughly one per minute. Expect it when testing the
  real send path repeatedly; it is not a misconfiguration. `admin/generate_link` mints
  a usable recovery token *without* sending mail, so it is the better tool for
  repeated testing.

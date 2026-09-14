# DoubleJ

The point-of-sale app for Double J (burgers, wraps, sourdough — a food truck). It is a
**host** of Acorn POS: the POS itself lives in the workspace package `@acorn/pos`
(`../Acorn/packages/pos`); this app supplies the Supabase project, the accounts, the
branding, the menu and the deployment. Live at **https://doublej.balloota.com**, running as
the Cloudflare Worker `doublej`.

Decisions that shape it (details in `../CLAUDE.md`): one till, one seller; cash only, in USD
and LBP with the rate captured per sale; **explicit business days** (a day stays open until
it is closed, so trade after midnight belongs to the day that is open); two roles, owner and
cashier.

## Layout

```
app/(auth)/          login, forgot/reset password, /auth/confirm   — host-owned
app/(pos)/**         the POS pages                                 — generated mount files (two lines each)
app/api/**           the POS routes                                — generated mount files
app/layout.tsx       root layout with <AcornPosProviders>
components/          AppShell (session + nav), BottomNav
lib/acorn-pos.ts     the module configuration (brand, time zone, currencies, paths, roles, ports)
middleware.ts        the auth guard (from the module) + the literal matcher
supabase/migrations/ the synced baseline (3 files, never edited here) + 20260909000004_host_bootstrap.sql
supabase/seed/       menu.sql — the menu as host data (not a migration)
supabase/config.toml the LOCAL dev stack only (never links to production)
scripts/             backup, release, refresh-dev, the launchd plist, reset-pos-data.sql, local-user.sh
public/              manifest.json, icons, _headers, sw.js (rendered from the module's template)
tests/               acorn-pos.contract.test.ts — the host contract (mounts, migrations, sw.js, matcher, Worker name)
```

Generated files are never edited by hand. Drift is fixed with the CLI from this directory:
`npx acorn-pos mount` (routes), `npx acorn-pos sync` (migrations copy + `sw.js`),
`npx acorn-pos render --prod-ref xvnhjjaxvhcvuhmdeaqd --dev-ref 127.0.0.1 --tag-prefix doublej-v`
(the scripts). The contract test fails until you do.

## Prerequisites

- Node 22 (`.nvmrc` at the workspace root) and npm 11; `npm install` runs **at the workspace
  root** (`../`), which holds the only lockfile.
- Docker Desktop and the Supabase CLI (`brew install supabase/tap/supabase`) for the local
  database.
- PostgreSQL 17 client tools (`brew install postgresql@17`) for `psql` and `pg_dump`.
- For deploys: `npx wrangler login` once (Marwan's Cloudflare account).

## Environments — the three-runtime rule

| Runtime | Command | Public vars from | Server-only vars from |
|---|---|---|---|
| Local dev | `npm run dev` (port **8889**) | `.env.development` (the local stack) | `.env.development` |
| Local Worker | `npm run preview` | baked at build from `.env.production` | `.dev.vars` |
| Deployed Worker | `npm run deploy` | baked at build from `.env.production` | `wrangler secret put` |

- `NEXT_PUBLIC_*` is frozen at build time.
- `.env.production` holds the production URL, publishable key and secret key. It is a build
  input; it never reaches the deployed Worker at runtime (the secret there comes from
  `wrangler secret put SUPABASE_SECRET_KEY`).
- `.env.local` loads in **both** environments and overrides both, so it holds tooling secrets
  only: `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD`. Never a Supabase URL or key.
- `.env.development` holds the local stack's values (see below).
- `next.config.ts` refuses a development run pointed at the production ref and a production
  build pointed at the local stack.
- The dev port 8889 must match `site_url` / `additional_redirect_urls` in
  `supabase/config.toml`, or auth emails link to whatever else is on that port.

Variable names are in `.env.example` and `.dev.vars.example`. Values are never committed.

## Running it locally

There is no hosted dev project (Free tier: both projects are production). The dev database
is the Supabase CLI stack on Docker, described by `supabase/config.toml` (CLI default ports,
auth URLs for port 8889, signup disabled like production; only db, API, auth, Studio and the
mail catcher are enabled).

```
cd DoubleJ
supabase start                    # first run pulls the images (minutes); later runs take seconds.
                                  # Applies supabase/migrations/ on an empty volume.
supabase status -o env            # API_URL, PUBLISHABLE_KEY, SECRET_KEY, DB_URL
```

Create `.env.development` once, from those values:

```
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<PUBLISHABLE_KEY from supabase status>
SUPABASE_SECRET_KEY=<SECRET_KEY from supabase status>
```

Load the menu and create test accounts (both are dev-only; `local-user.sh` refuses any
non-local stack):

```
psql "$(supabase status -o env | grep '^DB_URL' | cut -d= -f2- | tr -d '"')" -f supabase/seed/menu.sql
scripts/local-user.sh owner@doublej.test Owner-test-1234 owner
scripts/local-user.sh cashier@doublej.test Cashier-test-1234
```

Then:

```
npm run dev                       # http://localhost:8889
```

Alongside it: Studio at `http://127.0.0.1:54323` (tables, users), Mailpit at
`http://127.0.0.1:54324` (every auth email the local stack sends). `supabase db reset` wipes
the database and re-applies the migrations (then reload the menu and the accounts);
`supabase stop` keeps the data volume, `supabase stop --no-backup` discards it.

## Tests and checks

```
npm test               # the host contract test, then the module's whole suite (37 files)
npm run typecheck      # tsc
npm run lint           # eslint
npx acorn-pos mount --check && npx acorn-pos sync --check
npx next build         # what the deploy builds
```

The contract test asserts five things: every route in the module's manifest is mounted and
nothing unknown sits under a module-owned API path; the migrations are byte-identical copies
and host migrations sort after the baseline; `public/sw.js` is the rendered template;
`middleware.ts` carries the module's matcher; `wrangler.jsonc` names this host's Worker.
The SQL proofs live in the module (`../Acorn/packages/pos/scripts/db-proofs.sh`, Docker).

## Database

- **Migrations.** `supabase/migrations/` holds the module's three baseline files (synced,
  checksummed, never edited here) and the host bootstrap (`profiles`, the new-user trigger,
  the settings row: `Asia/Beirut`, explicit business days). A host change is a new,
  later-timestamped file (`supabase migration new <name>`); it may add columns and triggers
  to module tables, never replace a module function. Apply to production with
  `supabase db push --linked` after a backup. `supabase migration list --linked` shows what
  production has. **The CLI in this directory is linked to production**: a bare
  `supabase db push` targets production, and `supabase db reset --linked` would wipe it —
  the local stack is only ever touched through `supabase start` / `db reset` without
  `--linked`.
- **The menu** is host data in `supabase/seed/menu.sql`, idempotent by product name: edit a
  price there and re-run it, or edit in the app (Settings → Products) and keep the file as
  the record. Beverage prices were seeded at a provisional 90,000 LL/$ conversion and three
  unpriced drinks are hidden from the POS until priced.
- **Backups.** `scripts/backup_prod_db.sh` dumps the whole production database
  (`pg_dump`, gzip) to `~/Documents/WorkDocs/Clients/DoubleJ/db-backups/` and logs to
  `~/Library/Logs/doublej-backup.log`. It reads the Session-pooler connection string from
  `~/.config/doublej/backup.env` (`chmod 600`; the shape is `scripts/backup.env.example`).
  **Back up before ANY change to production**: the script must log `SUCCESS` before a
  `supabase db push` or a data-mutating script. Every day at 04:00 (after the latest close of
  an explicit business day) once the plist is installed: `cp scripts/com.doublej.dbbackup.plist ~/Library/LaunchAgents/ && launchctl
  load ~/Library/LaunchAgents/com.doublej.dbbackup.plist` (grant `/bin/bash` Full Disk
  Access if the backup folder is under `~/Documents`, or the retention prune fails).
- **Before go-live**, after the owner's soak on production: `scripts/reset-pos-data.sql` wipes
  tabs, sales, the ledger and the closes (dry run by default; change the final `rollback` to
  `commit`). Menu, settings and accounts survive.

## Accounts and roles

Public signup is disabled. Accounts are invited from the Supabase dashboard
(Authentication → Users → Invite user); the invite email goes through Resend from
`noreply@balloota.com` and lands on `/auth/confirm`, then the password page. Every new
account is a **cashier** (the bootstrap trigger creates its `profiles` row); an owner is
promoted by SQL over the pooler connection:

```
update profiles set role = 'owner' where id = (select id from auth.users where email = '<email>');
```

Owners see Stats, Settings, Products and the day-close review; cashiers ring sales, close the
day and may re-count within 12 hours. Sale-date edits are owner-only.

## Deploying

```
npm run deploy         # opennextjs-cloudflare build && deploy → the Worker `doublej`
```

`wrangler.jsonc` names the Worker and attaches `doublej.balloota.com` (Cloudflare writes the
DNS record). The app origin is sticky — every till's offline queue and PWA install bind to it
— so the subdomain is chosen once. Secrets: `npx wrangler secret put SUPABASE_SECRET_KEY`
(the production key). First deployed 2026-09-14.

Releases go through `npm run release -- <major|minor|patch>` (`scripts/release.sh`) once a git
remote exists (the script fetches `origin` first; there is none yet): tests →
`wrangler whoami` → the linked ref is production → backup → pending migrations pushed →
`--no-ff` merge to `main` → tag `doublej-vX.Y.Z` → deploy → push only if the deploy
succeeded. Database before app, always.

## Resources that exist outside this repo (Marwan's accounts)

The Supabase project `DoubleJ` (Free tier; signup disabled; Site URL
`https://doublej.balloota.com`; redirect allow-list for `/auth/confirm` and
`/reset-password`; SMTP through Resend; the invite and recovery templates on the token-hash
links), the Resend domain `balloota.com`, the Cloudflare Worker `doublej` with its secret and
custom domain, and `~/.config/doublej/backup.env`. Creating or changing any of these is done
by hand, never from a session.

## Conventions

`REVIEW-LOG.md` and `DEBT.md` live here, undated. Commits are small and imperative, merges
into `development` are `--no-ff`, nothing is pushed without being asked. See `../CLAUDE.md`.

# Mallool — Make & Bake

Point-of-sale, production, and finances app for the Mallool café + bakery. A Next.js 16
(App Router) + React 19 PWA backed by Supabase (Postgres + cookie auth via
`@supabase/ssr`), deployed to **Cloudflare Workers** with the
[`@opennextjs/cloudflare`](https://opennext.js.org/cloudflare) adapter.

- **Production** — Supabase project `Mallool` (`edtgarvbdjxdpielnnhz`, `ap-northeast-2`) +
  Cloudflare Worker `mallool` (custom domain **`acorn.mallool.com`**).
- **Development** — Supabase project `Mallool Dev` (`mptyxtsropymeduogefl`,
  `ap-northeast-1`), used by `next dev`.

Production is promoted with **two independent levers**: the **database**
(`supabase db push`) and the **app** (`npm run deploy`). Always migrate the DB first,
then deploy the app.

## Quick start (local dev)

```sh
npm install
# create .env.development from .env.example, using the DEV project's values:
#   NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, SUPABASE_SECRET_KEY
# All three must come from the SAME project — a dev URL with a prod key 401s silently.
npm run dev                          # http://localhost:8888 → DEV database
```

---

## Environment variables & files

### The three runtimes

Most environment confusion here comes from there being **three** places the app runs, each
of which gets its configuration from a different source. They do not share.

| Runtime | Command | Public vars from | Server-only vars from |
|---|---|---|---|
| **Local dev** | `npm run dev` (port **8888**) | `.env.development` (+ `.env.local` override) | same |
| **Local Worker** | `npm run preview` | baked in at build from `.env.production` | **`.dev.vars`** |
| **Deployed Worker** | `npm run deploy` | baked in at build from `.env.production` | **`wrangler secret put`** |

The consequences that actually bite:

- **`NEXT_PUBLIC_*` is frozen at build time.** The database a deployed build talks to is
  decided when the build runs, not when it serves a request.
- **`.env.production` does not reach the deployed Worker at runtime.** It is a *build*
  input. A server-only variable that exists only there will be `undefined` in production —
  it must also be set via `wrangler secret put`.
- **`npm run preview` reads neither** `.env.production` (for server vars) nor the deployed
  Worker's secrets. It reads `.dev.vars`. A value missing there surfaces as a runtime crash
  rather than a config error.
- **`.env.local` is loaded in both dev and prod builds and overrides both.** So nothing
  environment-specific may live there — otherwise dev silently borrows production's value.

### Two keys, and why they are named differently

Supabase gives each project a **publishable** key (public, safe in the browser, RLS applies)
and a **secret** key (`sb_secret_…`, bypasses RLS entirely and makes `auth.uid()` null).

The secret key is needed in two unrelated places, with different meanings:

- **The app**, server-side (`lib/supabase-admin.ts`) — must match whichever project the build
  points at, so it is `SUPABASE_SECRET_KEY` in `.env.development` *and* `.env.production`,
  each holding that project's key. A dev URL paired with a prod key is a silent `401` from
  PostgREST, not an obvious error.
- **The Python scripts** (`migrate_sheet.py`, `reset_live_data.py`) — always target
  **production**, so they read `MALLOOL_PROD_SECRET_KEY` from `.env.local`.

They are deliberately different names. Sharing one name would put an environment-specific
value in `.env.local`, which overrides both env files — exactly the failure above. The
explicit `PROD` in the scripts' name is also a safety cue: `reset_live_data.py` is not a
script you want ambiguity around.

### Files (every `.env*` is gitignored except the `.example` ones)

| Path | Committed | Loaded by | Contents |
|---|---|---|---|
| `MalloolApp/.env.development` | no | `next dev` | dev Supabase URL, publishable key, **dev** secret key |
| `MalloolApp/.env.production` | no | `next build` / `npm run deploy` | prod Supabase URL, publishable key, **prod** secret key |
| `MalloolApp/.env.local` | no | `next dev`, Python scripts, Supabase CLI | machine-local tool secrets only — nothing environment-specific |
| `MalloolApp/.env.example` | yes | — | template documenting the layout |
| `MalloolApp/.dev.vars` | no | `npm run preview` (local Worker) | server-side secrets for the local Worker |
| `MalloolApp/.dev.vars.example` | yes | — | template |
| `~/.mallool/backup.env` | outside repo (`chmod 600`) | backup + refresh scripts | prod/dev DB connection strings |

### Variables

| Variable | Lives in | Purpose | Read by |
|---|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | `.env.development` / `.env.production` | Supabase project URL (public) | `lib/supabase.ts`, `lib/supabase-server.ts`, `lib/supabase-admin.ts`, `middleware.ts` |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | `.env.development` / `.env.production` | Supabase publishable key (`sb_publishable_…`) | `lib/supabase.ts`, `lib/supabase-server.ts`, `middleware.ts` |
| `SUPABASE_SECRET_KEY` | `.env.development` / `.env.production`, `.dev.vars`, `wrangler secret` | Service key for **this environment's** project; bypasses RLS | `lib/supabase-admin.ts` |
| `MALLOOL_PROD_SECRET_KEY` | `.env.local` | **Production** service key for one-shot scripts | `scripts/migrate_sheet.py`, `scripts/reset_live_data.py` |
| `SUPABASE_ACCESS_TOKEN` | `.env.local` | Supabase CLI auth token | `supabase` CLI |
| `SUPABASE_DB_PASSWORD` | `.env.local` | Prod DB password for the CLI | `supabase db push` / `db dump` |
| `DISCORD_WEBHOOK_URL` | `.dev.vars` (local) / `wrangler secret` (prod) | Optional notifications — **not yet used in code** | — |
| `MALLOOL_DB_URL` | `~/.mallool/backup.env` | **Prod** session-pooler connection string | `scripts/backup_prod_db.sh`, `scripts/refresh-dev.sh` |
| `MALLOOL_DEV_DB_URL` | `~/.mallool/backup.env` | **Dev** session-pooler connection string | `scripts/refresh-dev.sh` |
| `DEV_DB_URL` | your shell (`export …`) | Dev DB connection for CLI promotion | `supabase db push --db-url` / `psql` |

`DEV_DB_URL` (shell) and `MALLOOL_DEV_DB_URL` (`backup.env`) are the **same** dev
session-pooler string, just consumed by different tools.

**Templates:** copy `.env.example` → `.env.development` / `.env.production` / `.env.local`,
and `scripts/backup.env.example` → `~/.mallool/backup.env`.

**Getting connection strings:** Supabase dashboard → **Connect** → **Direct** →
**Session pooler** (port `5432`, IPv4-friendly — required for `pg_dump` / `psql`; the
`6543` transaction pooler and IPv6-only direct connection won't work).

---

## Deployment (Cloudflare Workers)

One Worker serves the whole app; `middleware.ts` (edge) keeps every route except `/login`
behind the Supabase auth guard.

**One-time setup**
```sh
npx wrangler login
# after the first deploy, attach the domain in the Cloudflare dashboard:
#   Workers & Pages → mallool → Settings → Domains & Routes → add acorn.mallool.com
```

**Deploy**
```sh
npm run deploy       # build with .env.production, deploy Worker "mallool"
npm run preview      # build + run the Worker locally (workerd) before deploying
npm run cf-typegen   # regenerate Cloudflare binding types
```

**Worker secrets** (server-side values the deployed Worker needs at runtime — `.env.production`
is a *build* input and does not reach it):
```sh
npx wrangler secret put SUPABASE_SECRET_KEY   # prod service key
npx wrangler secret list                      # verify
```
For `npm run preview`, repeat the same values in `.dev.vars` — workerd reads neither
`.env.production` nor the deployed secrets.

**Config files:** `wrangler.jsonc` (Worker name, `nodejs_compat` +
`global_fetch_strictly_public`, assets + `WORKER_SELF_REFERENCE`), `open-next.config.ts`
(minimal — no incremental cache), `next.config.ts` (`initOpenNextCloudflareForDev()`),
`public/_headers` (immutable caching for `/_next/static`).

> The auth guard is `middleware.ts`, **not** `proxy.ts`: a Next 16 `proxy.ts` runs on the
> Node runtime, which OpenNext can't deploy — the edge `middleware` runtime is required.
> (Next logs a harmless "middleware is deprecated" warning at build.)

---

## Releasing to production

`scripts/release.sh`, wired to npm:

```sh
npm run release -- <major|minor|patch>            # cut a release
npm run release -- <major|minor|patch> --dry-run  # preview only — makes no changes
```

The release: runs **preflight** (clean tree · on `development` · in sync with origin ·
tests pass · Cloudflare authed) → **DB migrations**: if prod has un-applied migrations it
offers to apply them as part of the release — **dumps prod first** (the standing
backup-before-any-DB-change rule), then `supabase db push`, then re-verifies; declining
aborts → merges `development → main` (`--no-ff`) with a `Release vX.Y.Z` commit →
**annotated tag** on it → fast-forwards `development` up to `main` → `npm run deploy` →
pushes `main`, `development`, and the tag to origin **only if the deploy succeeded** (a
failed deploy prints retry + rollback commands and pushes nothing — note migrations
already applied stay applied; the pre-push dump is the revert point).

---

## Database

- **Migrations:** `supabase/migrations/<timestamp>_name.sql`. `supabase/schema.sql` is the
  canonical from-scratch schema; `supabase/seed.sql` seeds reference/catalog data.
- **Promotion (DB first, then app):**
  ```sh
  export DEV_DB_URL="…dev session pooler…"
  supabase db push --db-url "$DEV_DB_URL"     # 1. apply + test on DEV
  npm run release -- <bump>                   # 2. release: backs up prod, pushes the
                                              #    migrations (after confirming), deploys
  ```
  For a DB-only change (no app release), the manual pair still applies:
  ```sh
  set -a && source .env.local && set +a
  ./scripts/backup_prod_db.sh                 # back up prod (always, before any DB change)
  supabase db push --linked                   # then apply to PROD
  ```

---

## Backups (production DB → local)

- **Scheduled:** launchd agent `com.mallool.dbbackup` runs `scripts/backup_prod_db.sh`
  every **Fri / Sat / Sun at 23:00**, writing gzipped whole-DB dumps to
  `~/Documents/WorkDocs/Clients/Mallool/db-backups/` (log: `~/Library/Logs/mallool-backup.log`).
- **Manual:** `./scripts/backup_prod_db.sh`.
- **Requires:** `pg_dump` 17 (`brew install postgresql@17`) — no Docker. Creds in
  `~/.mallool/backup.env` (`MALLOOL_DB_URL`).
- **Retention:** 60 days. The auto-prune needs Full Disk Access for the launchd context;
  without it the dump still succeeds and old files just accumulate (they're tiny).

Install the schedule:
```sh
cp scripts/com.mallool.dbbackup.plist ~/Library/LaunchAgents/
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.mallool.dbbackup.plist
```

---

## Refresh dev from prod

Copy production business data into the dev project to reproduce a prod-specific case:

```sh
npm run refresh-dev
```

Requires `MALLOOL_DEV_DB_URL` in `~/.mallool/backup.env`. It wipes dev's `public`-schema
data, reloads it from prod (single transaction — a failure leaves dev untouched), and
keeps your dev login. Hard-guarded so it can **never** write to production.

---

## npm scripts

| Script | Does |
|---|---|
| `npm run dev` | Next dev server → **dev** database |
| `npm run build` / `start` | plain Next build / start |
| `npm run lint` / `test` | ESLint / Vitest |
| `npm run preview` | build + run the Cloudflare Worker locally |
| `npm run deploy` | build with `.env.production` + deploy to Cloudflare |
| `npm run cf-typegen` | regenerate Cloudflare binding types |
| `npm run release -- <bump>` | full production release (merge → tag → deploy → push) |
| `npm run refresh-dev` | copy prod business data into dev |

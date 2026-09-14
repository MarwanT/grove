# DoubleJ

A restaurant host app that mounts Acorn POS (`@acorn/pos`) with a restaurant menu. The
current priority. Stub until Stages 1–2 of `../docs/acorn-pos-extraction-plan-2026-09-08.md`.

## Environments — the three-runtime rule

| Runtime | Command | Public vars from | Server-only vars from |
|---|---|---|---|
| Local dev | `npm run dev` (port **8889**) | `.env.development` (the local Supabase CLI stack, `supabase start`) | `.env.development` |
| Local Worker | `npm run preview` | baked at build from `.env.production` | `.dev.vars` |
| Deployed Worker | `npm run deploy` | baked at build from `.env.production` | `wrangler secret put` |

- `NEXT_PUBLIC_*` is frozen at build time.
- `.env.production` is a build input; it never reaches the deployed Worker at runtime.
- `.env.local` loads in **both** dev and prod and overrides both, so it holds tooling
  secrets only (`SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD`) — never a Supabase URL or key.
- `next.config.ts` refuses to build when the URL points at the wrong project ref.
- The dev port 8889 must match the local stack's `site_url` and `additional_redirect_urls`
  in `supabase/config.toml`, or every auth email links to whatever else is on that port.

Variable names are in `.env.example` and `.dev.vars.example`. Values are never committed.

## Local development (the dev database is the Supabase CLI stack)

There is no hosted dev project. `supabase/config.toml` describes the local stack (ports are
the CLI defaults; auth URLs match port 8889; signup disabled like production):

```
supabase start                 # first run pulls the images; later runs take seconds
supabase status -o env         # API_URL, ANON_KEY (publishable), SERVICE_ROLE_KEY (secret)
supabase db reset              # applies supabase/migrations/ (the synced baseline + host bootstrap) from empty
supabase stop                  # keeps the data volume; `supabase stop --no-backup` discards it
```

`.env.development` holds the three values from `supabase status` under the app's names
(`NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321`, the anon key as the publishable key,
the service-role key as the secret key). Invite emails from the local stack land in Mailpit
at `http://127.0.0.1:54324`; a local account is created from the Studio at
`http://127.0.0.1:54323` (Authentication → Users → Invite) or with the admin API, then
promoted with `update profiles set role = 'owner' where id = '<uuid>'`.

`next.config.ts` refuses a development run pointed at the production ref and a production
build pointed at the local stack.

## Database rule

Back up before ANY change to a live database: `./scripts/backup_prod_db.sh` must log
`SUCCESS` with a non-trivial size before `supabase db push`. The script arrives with Stage 2
(from the Acorn templates) and must exist before the first live migration. Backups live
outside the repo (`~/Documents/WorkDocs/Clients/DoubleJ/db-backups`).

## Resources Marwan creates by hand (MANUAL)

The Supabase project `DoubleJ` (Free tier; signup disabled, Site URL
`https://doublej.balloota.com`, redirect allow-list, SMTP through Resend first, then the
token-hash email templates), the first owner and cashier accounts, the Cloudflare Worker
`doublej` with its `SUPABASE_SECRET_KEY` secret and the custom domain `doublej.balloota.com`,
and `~/.config/doublej/backup.env`. There is no hosted dev project: dev is the local Supabase CLI
stack. Never attempted from a session.

## Conventions

`REVIEW-LOG.md` and `DEBT.md` live here, undated. See `../CLAUDE.md`.

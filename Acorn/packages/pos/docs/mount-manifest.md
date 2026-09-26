# The route manifest and the `acorn-pos` CLI

`src/manifest.ts` lists every page and route-handler module the package ships and the
host path each mounts at (`ROUTE_MANIFEST`, 29 entries: 10 pages under `(pos)/…`, 19
routes under `api/…`). `src/manifest.test.ts` keeps it honest: every shipped module is
listed, every listed module exists, every named export is real.

## The mount file

A host file is exactly two lines, from `mountFileSource(entry)`:

```ts
import '@/lib/acorn-pos'
export { PATCH, DELETE } from '@acorn/pos/api/tabs/item-by-id'
```

The first line initialises the server config for that route's module graph (Next
bundles each route separately; without it `getAcornPos()` throws
`ACORN_POS_UNCONFIGURED`). The second re-exports the handlers or the page. Nothing else
belongs in the file; `--check` compares bytes.

## Commands (run from the host directory)

| Command | Does |
|---|---|
| `npx acorn-pos mount` | writes missing files; refuses to overwrite a drifted one without `--force`; names unknown files |
| `npx acorn-pos mount --check` | exit 1 on a missing, drifted, unknown or excluded-but-mounted file. *Unknown* = a `route.ts` under `app/api/{tabs,sales,day-closes,menu-sections,products}` that the manifest does not list and `acorn-pos.json` does not exclude |
| `npx acorn-pos sync` | copies `supabase/migrations/*.sql` byte for byte and renders `assets/sw.js` → `public/sw.js` (`__ACORN_SW_CACHE__` ← `brand.swCacheName`, `__ACORN_SW_SHELL__` ← `--shell`, else `acorn-pos.json`'s `swShell`, else `paths.home` read textually from `lib/acorn-pos.ts`; `--sw-cache` overrides the name) |
| `npx acorn-pos sync --check` | exit 1 on a missing or differing copy, or a host migration that sorts before the baseline (unless `acorn-pos.json` allows a pre-baseline history) |

| `npx acorn-pos render [--prod-ref X --dev-ref Y --tag-prefix doublej-v --no-bootstrap --no-reset-sql …]` | renders `templates/`: scripts always (`--no-reset-sql` skips the module's reset script), `lib/acorn-pos.ts`, `wrangler.jsonc`, `public/manifest.json`, `public/_headers` and the host bootstrap migration only when absent (`--no-bootstrap` skips it for a host that already has `profiles`); the bootstrap is stamped after the last baseline file whatever the clock says; a local dev stack is `--dev-ref 127.0.0.1` (see the CLI header) |

## `acorn-pos.json` — a host that does not mount everything

Optional, at the host root, read by the CLI and by `assertHostMounts` / `assertMigrationsSynced`
so they agree. A host without it (DoubleJ) mounts all 29 entries with every default.

```json
{
  "exclude": ["pages/overview", "pages/stats", "pages/products", "pages/products-new", "pages/products-edit", "api/products/index", "api/products/by-id"],
  "swShell": "/pos",
  "preBaselineMigrations": "allow"
}
```

- `exclude` — manifest module ids (`entry.module`) the host keeps its own versions of. Their
  paths may hold a host file or nothing; a generated mount file there is the `excluded`
  problem (delete it or drop the exclusion). A host `route.ts` under a module-owned API
  directory at an excluded path is not unknown; any other unlisted route still is. Exclude a
  page together with the API routes only it calls (the module's product pages and
  `api/products/*` go together; nothing checks this).
- `swShell` — the offline shell the service worker falls back to, when the page a signed-in
  user lands on (`paths.home`) is not the page the till keeps cached (Mallool: home
  `/overview`, shell `/pos`). `assertServiceWorkerSynced` reads it when the host passes no `shell`.
- `preBaselineMigrations` — `"allow"` for a host whose migration history predates the module
  (Mallool's 68 files); the byte-for-byte check of the module files stays, only the ordering
  rule is skipped. Default `"refuse"`.

An unknown key or id refuses every command. The example above is Mallool's.

The CLI runs the package's TypeScript itself (Node ≥ 22.13: `bin/ts-resolve-hooks.mjs` resolves
the extension-less imports and strips the types with `stripTypeScriptTypes`, so it also works
from a host's `node_modules`), so the checks in `src/testing/checks.ts` are the same code the
vitest assertions use.

## The contract test

```ts
import { assertHostMounts, assertMigrationsSynced, assertServiceWorkerSynced, assertMiddlewareMatcher, assertWorkerName } from '@acorn/pos/testing'
```

Each throws with the full list of problems. `assertMigrationsSynced` also refuses a host
migration that sorts before the last baseline file (Supabase applies them in filename
order, and the host bootstrap writes the settings row the baseline creates).
`assertWorkerName` checks `wrangler.jsonc`'s `name` (and the self-reference service)
equal `brand.swCacheName` — a host started from another host's file would otherwise deploy
over that host's live Worker. `assertMiddlewareMatcher` reads the literal
`matcher: [ … ]` from `middleware.ts` and compares it to `MIDDLEWARE_MATCHER` — Next
needs the literal, the module needs to know it did not drift. DoubleJ's copy is
`DoubleJ/tests/acorn-pos.contract.test.ts`.

## Adding a page or route to the package

1. Add the module under `src/pages/` or `src/api/`.
2. Add its entry to `ROUTE_MANIFEST` (the manifest test fails until you do).
3. If it is a money route, classify it in `src/routeGates.test.ts`; if it is a tab call in
   the client API, classify it in `GATED_TAB_MUTATORS` / `UNGATED_TAB_CALLS`
   (`src/core/client/api.census.test.ts` fails until you do).
4. Hosts run `npx acorn-pos mount`; their contract test tells them when.

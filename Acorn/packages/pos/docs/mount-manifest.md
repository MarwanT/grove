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
| `npx acorn-pos mount --check` | exit 1 on a missing, drifted or unknown file. *Unknown* = a `route.ts` under `app/api/{tabs,sales,day-closes,menu-sections,products}` that the manifest does not list |
| `npx acorn-pos sync` | copies `supabase/migrations/*.sql` byte for byte and renders `assets/sw.js` → `public/sw.js` (`__ACORN_SW_CACHE__` ← `brand.swCacheName`, `__ACORN_SW_SHELL__` ← `paths.home`, both read textually from `lib/acorn-pos.ts` or passed as `--sw-cache` / `--shell`) |
| `npx acorn-pos sync --check` | exit 1 on a missing or differing copy |
| `npx acorn-pos render [--prod-ref X --dev-ref Y …]` | renders `templates/` (see `docs/contract.md` and the CLI header) |

The CLI runs the package's TypeScript under Node's type stripping (Node ≥ 22.6; the
`bin/ts-resolve-hooks.mjs` hook resolves the extension-less imports), so the checks in
`src/testing/checks.ts` are the same code the vitest assertions use.

## The contract test

```ts
import { assertHostMounts, assertMigrationsSynced, assertServiceWorkerSynced, assertMiddlewareMatcher } from '@acorn/pos/testing'
```

Each throws with the full list of problems. `assertMiddlewareMatcher` reads the literal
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

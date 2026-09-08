# Packaging spike — result (2026-09-08)

Stage 1 step 1.0 of `acorn-pos-stage1-plan-2026-09-08.md`. Question: can a TypeScript-source
workspace package supply Server Components, `'use client'` components, route handlers and a
middleware helper to a Next.js 16 host that builds with `@opennextjs/cloudflare` and runs on
a Worker? **Answer: yes.** Files are on the throwaway branch `spike/packaging` (kept until the
real package skeleton lands in Stage 1 commit 3, then deleted).

## What was built

`@acorn/pos` (stub) with `exports` `./pages/*`, `./api/*`, `./providers`, `./server`,
`./middleware`, `./styles.css`: an async server page reading `cookies()` and the config
singleton, a `[id]` page with the `params` promise, a client counter with `bg-fuchsia-500`,
a `GET`/`POST` handler with params, `createAuthMiddleware` adding a header, a `server-only`
singleton, a `'use client'` context provider, a vitest using `idb` under `fake-indexeddb`.
`DoubleJ` (bare host) with Mallool's five config files, thin re-export files carrying
`import '@/lib/acorn-pos'`, `<AcornPosProviders>` in the root layout, `@import
"@acorn/pos/styles.css"` + `@source "../../Acorn/packages/pos/src"` in `globals.css`.

## Pass criteria, observed

| Criterion | Result |
|---|---|
| `npm run typecheck` (both workspaces) | clean; the `.next/types` route constraint accepts the re-exported handler with its `params` promise |
| `npm test -w @acorn/pos` | 1 passed (IndexedDB round-trip) |
| `next build` | 4 routes + middleware; no "inferred your workspace root" warning in the output |
| `opennextjs-cloudflare build` | one-line monorepo shim `export { handler } from "./DoubleJ/handler.mjs"`; 3 `ACORN_SPIKE_` markers in the app bundle |
| Tailwind saw the package | `bg-fuchsia-500` in the emitted CSS; `.acorn-spike-banner` from the package CSS present |
| `wrangler dev` + curl | `/spike` 200 with `x-acorn-spike: ACORN_SPIKE_MIDDLEWARE`; `/spike/abc` renders the id; `/api/spike/abc` → `{"id":"abc","brand":"DoubleJ",…}`; `POST` echoes the body; `?bounce=1` → 307; `/` → 307 `/spike` |
| Hydration in Chrome | counter 0 → 1 on a real click → 2 on a DOM click; React fiber and props attached to the button; no console errors |
| `wrangler deploy --dry-run` | bundle built, bindings `WORKER_SELF_REFERENCE` and `ASSETS` listed |

## Findings that change Stage 1

1. **Root `overrides` are mandatory.** npm auto-installs the package's peer `next` and `react`
   at the workspace root at the newest version matching the range (16.3.4 / 19.2.8) while the
   host pins exact versions (16.2.12 / 19.2.4), producing two copies of each and a type error
   on `NextRequest`. `"overrides": { "next": "16.2.12", "react": "19.2.4", "react-dom": "19.2.4" }`
   in the root `package.json` collapses the tree to one copy. Lands in the root file
   with Stage 1 commit 3 (the package skeleton), which is when the peers first exist.
2. **Pin the adapter exactly.** `@opennextjs/cloudflare@^1.20.2` now resolves to 1.20.6, whose
   peer range excludes Next 16.2.x. Mallool's lockfile holds 1.20.2 (peer `>=16.2.11`), so
   DoubleJ pins `"@opennextjs/cloudflare": "1.20.2"` and `"wrangler": "4.118.0"`. Moving both
   hosts to Next 16.3.x later lifts the pin; that is a Mallool decision, not Stage 1's.
3. `outputFileTracingRoot: fileURLToPath(new URL('..', import.meta.url))` works in
   `next.config.ts`; OpenNext then emits the shim above.
4. `@import "@acorn/pos/styles.css"` resolves through the package `exports` map under
   Tailwind v4; the `@source` directive is what makes package class names emit.
5. Next 16.2 warns that the `middleware` file convention is deprecated in favour of `proxy`.
   Expected and ignored: `proxy.ts` is Node-only and OpenNext cannot deploy it (Mallool's
   own note).
6. **Always `npx --no-install`** or `npm run …` inside the workspace: a bare `npx next build`
   fetched Next 16.3.4 from the npx cache and ran that instead of the pinned version.
7. For browser smoke tests through the Chrome extension, click by coordinates or dispatch a
   DOM event; a reference-based click did not reach React's handler.

## Not exercised

`transpilePackages` was set from the start, so whether Turbopack needs it for a symlinked
source package is unknown (harmless to keep). A tarball install under `node_modules` (Stage 3,
Mallool) was not tried. No database, no auth, no service worker.

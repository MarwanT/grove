/**
 * The route manifest: every page and route-handler module the package ships, with the
 * host path it must be mounted at. `acorn-pos mount` writes the host files from it and
 * `acorn-pos mount --check` (and `assertHostMounts`) verify them. Filled in as the
 * layers move (Stage 1 commit 9).
 */
export type RouteEntry = {
  /** Path under the host's `app/`, e.g. `(pos)/pos/page.tsx` or `api/tabs/sync/route.ts`. */
  hostPath: string
  /** The package subpath the host file re-exports from, e.g. `pages/pos`. */
  module: string
  /** Named exports to re-export (`['default']`, `['default', 'metadata']`, `['GET', 'POST']`). */
  exports: readonly string[]
}

export const ROUTE_MANIFEST: readonly RouteEntry[] = []

import { describe, it } from 'vitest'
import { fileURLToPath } from 'node:url'
import {
  assertHostMounts, assertMigrationsSynced, assertServiceWorkerSynced, assertMiddlewareMatcher,
} from '@acorn/pos/testing'
import { acornPos } from '@/lib/acorn-pos'

const host = fileURLToPath(new URL('..', import.meta.url))

/**
 * The Acorn POS host contract (Acorn/packages/pos/docs/mount-manifest.md). Each check
 * throws with the full list of drift; the fix is always the CLI, never a hand edit:
 *   npx acorn-pos mount        — the route files
 *   npx acorn-pos sync         — the migrations copy and public/sw.js
 */
describe('Acorn POS host contract', () => {
  it('mounts every route in the manifest, and nothing unknown under a module-owned path', () => {
    assertHostMounts(host)
  })
  it('carries byte-identical copies of the baseline migrations', () => {
    assertMigrationsSynced(host)
  })
  it('serves the service worker rendered for this brand and shell', () => {
    assertServiceWorkerSynced(host, { swCacheName: acornPos.brand.swCacheName, shell: acornPos.paths.home })
  })
  it('keeps the literal middleware matcher equal to MIDDLEWARE_MATCHER', () => {
    assertMiddlewareMatcher(host)
  })
})

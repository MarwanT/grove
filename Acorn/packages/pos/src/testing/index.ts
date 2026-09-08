/**
 * `@acorn/pos/testing` — the host contract as vitest assertions. A host's
 * `tests/acorn-pos.contract.test.ts` calls the four `assert*` functions; each throws
 * with the full list of problems so one run names every drift.
 *
 *   import { assertHostMounts, assertMigrationsSynced, assertServiceWorkerSynced, assertMiddlewareMatcher } from '@acorn/pos/testing'
 *   const host = fileURLToPath(new URL('..', import.meta.url))
 *   it('mounts every route', () => assertHostMounts(host))
 *   it('carries the migrations', () => assertMigrationsSynced(host))
 *   it('serves the rendered service worker', () => assertServiceWorkerSynced(host, { swCacheName: acornPos.brand.swCacheName, shell: acornPos.paths.home }))
 *   it('keeps the middleware matcher', () => assertMiddlewareMatcher(host))
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { MIDDLEWARE_MATCHER } from '../middleware'
import {
  checkHostMounts, checkMigrationsSynced, checkServiceWorkerSynced, readMiddlewareMatcher, readWorkerName,
  type ServiceWorkerVars,
} from './checks'

export { renderServiceWorker, readMiddlewareMatcher, readWorkerName, MODULE_OWNED_API_DIRS } from './checks'
export type { MountProblem, SyncProblem, ServiceWorkerVars } from './checks'

/** The package root (…/packages/pos), for the migrations directory and the SW template. */
export const PACKAGE_ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))))

export function assertHostMounts(hostRoot: string, configModule = '@/lib/acorn-pos'): void {
  const problems = checkHostMounts(join(hostRoot, 'app'), configModule)
  if (problems.length) {
    throw new Error(
      'Host mounts out of sync with the route manifest (run `npx acorn-pos mount`):\n' +
      problems.map(p => `  ${p.kind.padEnd(7)} app/${p.hostPath}`).join('\n'),
    )
  }
}

export function assertMigrationsSynced(hostRoot: string): void {
  const problems = checkMigrationsSynced(join(PACKAGE_ROOT, 'supabase', 'migrations'), join(hostRoot, 'supabase', 'migrations'))
  if (problems.length) {
    throw new Error(
      'Host migrations out of sync with the package (run `npx acorn-pos sync`; an `order` problem is a host migration that sorts before the baseline — rename it):\n' +
      problems.map(p => `  ${p.kind.padEnd(7)} supabase/migrations/${p.file}`).join('\n'),
    )
  }
}

export function assertServiceWorkerSynced(hostRoot: string, vars: ServiceWorkerVars): void {
  const problems = checkServiceWorkerSynced(join(PACKAGE_ROOT, 'assets', 'sw.js'), join(hostRoot, 'public', 'sw.js'), vars)
  if (problems.length) {
    throw new Error(`public/sw.js is ${problems[0].kind} — the rendered assets/sw.js template (run \`npx acorn-pos sync\`)`)
  }
}

export function assertMiddlewareMatcher(hostRoot: string, middlewareFile = 'middleware.ts'): void {
  const found = readMiddlewareMatcher(readFileSync(join(hostRoot, middlewareFile), 'utf8'))
  if (!found) throw new Error(`${middlewareFile}: no literal \`matcher: [ … ]\` found`)
  const expected = [...MIDDLEWARE_MATCHER]
  if (JSON.stringify(found) !== JSON.stringify(expected)) {
    throw new Error(`${middlewareFile} matcher ${JSON.stringify(found)} must equal MIDDLEWARE_MATCHER ${JSON.stringify(expected)}`)
  }
}

/** The Worker name is the brand's slug: a host started from Mallool's wrangler.jsonc would
 *  otherwise deploy OVER Mallool's live Worker on its first `npm run deploy`. */
export function assertWorkerName(hostRoot: string, expected: string, wranglerFile = 'wrangler.jsonc'): void {
  const found = readWorkerName(readFileSync(join(hostRoot, wranglerFile), 'utf8'))
  if (found !== expected) throw new Error(`${wranglerFile} name ${JSON.stringify(found)} must equal brand.swCacheName ${JSON.stringify(expected)}`)
  const src = readFileSync(join(hostRoot, wranglerFile), 'utf8')
  const svc = /"service"\s*:\s*"([^"]+)"/.exec(src)?.[1]
  if (svc !== undefined && svc !== expected) throw new Error(`${wranglerFile} WORKER_SELF_REFERENCE service ${JSON.stringify(svc)} must equal ${JSON.stringify(expected)}`)
}

/**
 * `@acorn/pos/testing` — the host contract as vitest assertions. A host's
 * `tests/acorn-pos.contract.test.ts` calls the five `assert*` functions; each throws
 * with the full list of problems so one run names every drift. The mount and migration
 * assertions read the host's optional `acorn-pos.json` (./hostConfig.ts) the way the CLI does.
 *
 *   import { assertHostMounts, assertMigrationsSynced, assertServiceWorkerSynced, assertMiddlewareMatcher, assertWorkerName } from '@acorn/pos/testing'
 *   const host = fileURLToPath(new URL('..', import.meta.url))
 *   it('mounts every route', () => assertHostMounts(host))
 *   it('carries the migrations', () => assertMigrationsSynced(host))
 *   it('serves the rendered service worker', () => assertServiceWorkerSynced(host, { swCacheName: acornPos.brand.swCacheName, shell: acornPos.paths.home }))
 *   it('keeps the middleware matcher', () => assertMiddlewareMatcher(host))
 *   it('deploys under its own Worker name', () => assertWorkerName(host, acornPos.brand.swCacheName))
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { MIDDLEWARE_MATCHER } from '../middleware'
import {
  checkHostMounts, checkMigrationsSynced, checkServiceWorkerSynced, readMiddlewareMatcher, readWorkerName,
} from './checks'
import { readHostConfig } from './hostConfig'

export { renderServiceWorker, readMiddlewareMatcher, readWorkerName, MODULE_OWNED_API_DIRS } from './checks'
export type { MountProblem, SyncProblem, ServiceWorkerVars } from './checks'
export { readHostConfig, parseHostConfig, HOST_CONFIG_FILE, DEFAULT_HOST_CONFIG } from './hostConfig'
export type { HostToolingConfig } from './hostConfig'

/** The package root (…/packages/pos), for the migrations directory and the SW template. */
export const PACKAGE_ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))))

export function assertHostMounts(hostRoot: string, configModule = '@/lib/acorn-pos'): void {
  const { exclude } = readHostConfig(hostRoot)
  const problems = checkHostMounts(join(hostRoot, 'app'), configModule, exclude)
  if (problems.length) {
    throw new Error(
      'Host mounts out of sync with the route manifest (run `npx acorn-pos mount`; an `excluded` problem is a generated mount file at a path acorn-pos.json excludes — delete it or drop the exclusion):\n' +
      problems.map(p => `  ${p.kind.padEnd(8)} app/${p.hostPath}`).join('\n'),
    )
  }
}

export function assertMigrationsSynced(hostRoot: string): void {
  const { preBaselineMigrations } = readHostConfig(hostRoot)
  const problems = checkMigrationsSynced(join(PACKAGE_ROOT, 'supabase', 'migrations'), join(hostRoot, 'supabase', 'migrations'), preBaselineMigrations)
  if (problems.length) {
    throw new Error(
      'Host migrations out of sync with the package (run `npx acorn-pos sync`; an `order` problem is a host migration that sorts before the baseline — rename it, or set "preBaselineMigrations": "allow" in acorn-pos.json for a history that predates the module):\n' +
      problems.map(p => `  ${p.kind.padEnd(7)} supabase/migrations/${p.file}`).join('\n'),
    )
  }
}

/** `shell` may be left out when acorn-pos.json names `swShell` — then the assertion and the CLI read the same value. */
export function assertServiceWorkerSynced(hostRoot: string, vars: { swCacheName: string; shell?: string }): void {
  const shell = vars.shell ?? readHostConfig(hostRoot).swShell
  if (!shell) throw new Error('assertServiceWorkerSynced: pass `shell` (paths.home) or set "swShell" in acorn-pos.json')
  const problems = checkServiceWorkerSynced(join(PACKAGE_ROOT, 'assets', 'sw.js'), join(hostRoot, 'public', 'sw.js'), { swCacheName: vars.swCacheName, shell })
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

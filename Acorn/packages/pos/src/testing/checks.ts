/**
 * The host-contract checks, as pure functions over the filesystem. Shared by the
 * `acorn-pos` CLI (`mount --check`, `sync --check`) and the vitest `assert*` wrappers in
 * ./index.ts, so the two can never disagree about what "in sync" means.
 *
 * Loaded by the CLI under Node's type stripping (bin/ts-resolve-hooks.mjs resolves the
 * extension-less imports) and by vitest; keep it free of anything else.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { ROUTE_MANIFEST, mountFileSource, type RouteEntry } from '../manifest'

/** API directories the module owns: a host file under one of these that the manifest
 *  does not name is a mistake (it shadows or fragments the module's surface). */
export const MODULE_OWNED_API_DIRS = ['tabs', 'sales', 'day-closes', 'menu-sections', 'products'] as const

export type MountProblem =
  | { kind: 'missing';  hostPath: string; entry: RouteEntry }
  | { kind: 'drift';    hostPath: string; entry: RouteEntry }
  | { kind: 'unknown';  hostPath: string }
  /** An entry the host excludes (acorn-pos.json) but whose generated mount file is present. */
  | { kind: 'excluded'; hostPath: string; entry: RouteEntry }

function walk(dir: string, acc: string[] = []): string[] {
  if (!existsSync(dir)) return acc
  for (const e of readdirSync(dir)) {
    const f = join(dir, e)
    if (statSync(f).isDirectory()) walk(f, acc)
    else acc.push(f)
  }
  return acc
}

const posix = (p: string) => p.split(sep).join('/')

/** Every manifest entry present at `appDir/<hostPath>` with exactly the generated two lines,
 *  and nothing unlisted under a module-owned API directory. An entry in `exclude` (manifest
 *  module ids, from acorn-pos.json) is the host's own: its path may hold a host file or
 *  nothing, but never the generated mount file. */
export function checkHostMounts(appDir: string, configModule = '@/lib/acorn-pos', exclude: readonly string[] = []): MountProblem[] {
  const problems: MountProblem[] = []
  const listed = new Set<string>()
  const excluded = new Set(exclude)
  for (const entry of ROUTE_MANIFEST) {
    listed.add(entry.hostPath)
    const file = join(appDir, entry.hostPath)
    if (excluded.has(entry.module)) {
      if (existsSync(file) && readFileSync(file, 'utf8') === mountFileSource(entry, configModule)) {
        problems.push({ kind: 'excluded', hostPath: entry.hostPath, entry })
      }
      continue
    }
    if (!existsSync(file)) { problems.push({ kind: 'missing', hostPath: entry.hostPath, entry }); continue }
    if (readFileSync(file, 'utf8') !== mountFileSource(entry, configModule)) {
      problems.push({ kind: 'drift', hostPath: entry.hostPath, entry })
    }
  }
  for (const dir of MODULE_OWNED_API_DIRS) {
    for (const f of walk(join(appDir, 'api', dir))) {
      const hostPath = posix(relative(appDir, f))
      if (/\/route\.tsx?$/.test(hostPath) && !listed.has(hostPath)) problems.push({ kind: 'unknown', hostPath })
    }
  }
  return problems
}

export type SyncProblem = { kind: 'missing' | 'drift' | 'order'; file: string }

/** Every `*.sql` in the package's migrations directory has a byte-identical copy in the host's. */
export function checkMigrationsSynced(pkgMigrationsDir: string, hostMigrationsDir: string, preBaselineMigrations: 'allow' | 'refuse' = 'refuse'): SyncProblem[] {
  const problems: SyncProblem[] = []
  for (const name of readdirSync(pkgMigrationsDir).filter(n => n.endsWith('.sql')).sort()) {
    const host = join(hostMigrationsDir, name)
    if (!existsSync(host)) { problems.push({ kind: 'missing', file: name }); continue }
    if (!readFileSync(pkgMigrationsDir + '/' + name).equals(readFileSync(host))) problems.push({ kind: 'drift', file: name })
  }
  // Supabase applies migrations in filename order, and a host's own migrations (its
  // bootstrap writes the settings row the baseline creates) must come AFTER the module's
  // BASELINE files — a host file that sorts before the last `_acorn_pos_baseline_` file is
  // an error. Later module migrations may legitimately sort after a host's own files.
  // A host whose schema predates the module (Mallool: 68 files before the baseline) says
  // `"preBaselineMigrations": "allow"` in acorn-pos.json and the rule is skipped.
  const pkgNames = readdirSync(pkgMigrationsDir).filter(n => n.endsWith('.sql')).sort()
  const last = pkgNames.filter(n => n.includes('_acorn_pos_baseline_')).at(-1)
  if (last && preBaselineMigrations === 'refuse' && existsSync(hostMigrationsDir)) {
    for (const name of readdirSync(hostMigrationsDir).filter(n => n.endsWith('.sql')).sort()) {
      if (!pkgNames.includes(name) && name < last) problems.push({ kind: 'order', file: name })
    }
  }
  return problems
}

/** The `name` in a host's wrangler.jsonc (JSONC: comments stripped first). Null when absent. */
export function readWorkerName(wranglerSource: string): string | null {
  const stripped = wranglerSource.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
  return /"name"\s*:\s*"([^"]+)"/.exec(stripped)?.[1] ?? null
}

export type ServiceWorkerVars = { swCacheName: string; shell: string }

/** The template with its two placeholders filled. */
export function renderServiceWorker(template: string, vars: ServiceWorkerVars): string {
  return template.replaceAll('__ACORN_SW_CACHE__', vars.swCacheName).replaceAll('__ACORN_SW_SHELL__', vars.shell)
}

/** The host's `public/sw.js` is the rendered template, byte for byte. */
export function checkServiceWorkerSynced(templatePath: string, hostSwPath: string, vars: ServiceWorkerVars): SyncProblem[] {
  if (!existsSync(hostSwPath)) return [{ kind: 'missing', file: hostSwPath }]
  const expected = renderServiceWorker(readFileSync(templatePath, 'utf8'), vars)
  return readFileSync(hostSwPath, 'utf8') === expected ? [] : [{ kind: 'drift', file: hostSwPath }]
}

/** The string literals inside the host middleware's `matcher: [ … ]` (Next reads it statically,
 *  so it must be a literal there; this reads it the same way). Null when no matcher is found. */
export function readMiddlewareMatcher(middlewareSource: string): string[] | null {
  const m = /matcher:\s*\[([\s\S]*?)\]/.exec(middlewareSource)
  if (!m) return null
  return [...m[1].matchAll(/'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"/g)].map(x => x[1] ?? x[2])
}

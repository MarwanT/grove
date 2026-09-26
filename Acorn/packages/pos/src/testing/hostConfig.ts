/**
 * `acorn-pos.json` — the host's tooling settings, read by the CLI and by the vitest
 * assertions so the two agree. Optional: a host without the file mounts every manifest
 * entry and keeps every default (DoubleJ). A host that keeps its own pages at some of the
 * module's URLs, or that had a schema before the module (Mallool), says so here.
 *
 *   {
 *     "exclude": ["pages/overview", "api/products/index"],   // manifest module ids NOT mounted
 *     "swShell": "/pos",                                       // the service worker's offline shell when it is not paths.home
 *     "preBaselineMigrations": "allow"                         // the host's history sorts before the baseline; skip the order rule
 *   }
 *
 * Loaded by the CLI through bin/ts-resolve-hooks.mjs; keep it free of anything but node.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ROUTE_MANIFEST } from '../manifest'

export const HOST_CONFIG_FILE = 'acorn-pos.json'

export type HostToolingConfig = {
  /** Manifest module ids (`entry.module`) the host does not mount; a host-owned file may sit at their paths. */
  exclude: string[]
  /** The offline shell the service worker falls back to; defaults to `paths.home` in the CLI. */
  swShell?: string
  /** `'refuse'` (default): a host migration sorting before the baseline is an error. `'allow'`: the host's history predates the module. */
  preBaselineMigrations: 'allow' | 'refuse'
}

export const DEFAULT_HOST_CONFIG: HostToolingConfig = { exclude: [], preBaselineMigrations: 'refuse' }

const KEYS = new Set(['exclude', 'swShell', 'preBaselineMigrations'])

/** Parse and validate the file's contents. Throws with every problem named. */
export function parseHostConfig(source: string): HostToolingConfig {
  let raw: unknown
  try { raw = JSON.parse(source) } catch (e) { throw new Error(`${HOST_CONFIG_FILE}: not valid JSON (${(e as Error).message})`) }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`${HOST_CONFIG_FILE}: must be a JSON object`)
  const obj = raw as Record<string, unknown>
  const problems: string[] = []
  for (const k of Object.keys(obj)) if (!KEYS.has(k)) problems.push(`unknown key "${k}" (allowed: ${[...KEYS].join(', ')})`)

  const ids = new Set(ROUTE_MANIFEST.map(e => e.module))
  let exclude: string[] = []
  if (obj.exclude !== undefined) {
    if (!Array.isArray(obj.exclude) || !obj.exclude.every(x => typeof x === 'string')) problems.push('"exclude" must be an array of manifest module ids')
    else {
      exclude = obj.exclude as string[]
      for (const id of exclude) if (!ids.has(id)) problems.push(`"exclude" names "${id}", which is not a manifest module id`)
      const dup = exclude.filter((id, i) => exclude.indexOf(id) !== i)
      if (dup.length) problems.push(`"exclude" lists ${[...new Set(dup)].map(d => `"${d}"`).join(', ')} more than once`)
    }
  }
  let swShell: string | undefined
  if (obj.swShell !== undefined) {
    if (typeof obj.swShell !== 'string' || !obj.swShell.startsWith('/')) problems.push('"swShell" must be a path starting with "/"')
    else swShell = obj.swShell
  }
  let preBaselineMigrations: HostToolingConfig['preBaselineMigrations'] = 'refuse'
  if (obj.preBaselineMigrations !== undefined) {
    if (obj.preBaselineMigrations !== 'allow' && obj.preBaselineMigrations !== 'refuse') problems.push('"preBaselineMigrations" must be "allow" or "refuse"')
    else preBaselineMigrations = obj.preBaselineMigrations
  }
  if (problems.length) throw new Error(`${HOST_CONFIG_FILE}:\n` + problems.map(p => `  ${p}`).join('\n'))
  return { exclude, swShell, preBaselineMigrations }
}

/** The host's settings, or the defaults when the file is absent. */
export function readHostConfig(hostRoot: string): HostToolingConfig {
  const file = join(hostRoot, HOST_CONFIG_FILE)
  if (!existsSync(file)) return DEFAULT_HOST_CONFIG
  return parseHostConfig(readFileSync(file, 'utf8'))
}

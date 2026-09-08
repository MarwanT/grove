#!/usr/bin/env node
/**
 * acorn-pos — keeps a host in sync with the package (docs/mount-manifest.md).
 *
 *   acorn-pos mount [--check] [--force] [--app app] [--config @/lib/acorn-pos]
 *       Writes the host's route files from the manifest (two lines each). --check only
 *       reports: missing, drifted, or unknown files under a module-owned API path.
 *       A drifted file is not overwritten without --force.
 *
 *   acorn-pos sync [--check] [--sw-cache name] [--shell /pos]
 *       Copies the baseline migrations into supabase/migrations/ (byte-identical) and
 *       renders assets/sw.js into public/sw.js. The two render values default to what
 *       lib/acorn-pos.ts declares (read textually: brand.swCacheName and paths.home).
 *
 * Runs from the host directory. Exit 1 on any problem in --check mode.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { register } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// The checks live in TypeScript (src/testing/checks.ts) so the vitest assertions and this
// CLI share them. Node 22.6+ strips types; on a Node that has it behind a flag, re-run.
if (!process.features?.typescript) {
  const r = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', ...process.argv.slice(1)], { stdio: 'inherit' })
  process.exit(r.status ?? 1)
}
register('./ts-resolve-hooks.mjs', import.meta.url)

const { ROUTE_MANIFEST, mountFileSource } = await import('../src/manifest.ts')
const { checkHostMounts, checkMigrationsSynced, checkServiceWorkerSynced, renderServiceWorker } = await import('../src/testing/checks.ts')

const PKG  = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const HOST = process.cwd()

const [cmd, ...rest] = process.argv.slice(2)
const flags = {}
for (let i = 0; i < rest.length; i++) {
  const a = rest[i]
  if (!a.startsWith('--')) fail(`unexpected argument ${a}`)
  const key = a.slice(2)
  if (key === 'check' || key === 'force') flags[key] = true
  else flags[key] = rest[++i] ?? fail(`--${key} needs a value`)
}

function fail(msg) { console.error(`acorn-pos: ${msg}`); process.exit(1) }

if (cmd === 'mount') mount()
else if (cmd === 'sync') sync()
else fail('usage: acorn-pos <mount|sync> [--check] [--force] [--app dir] [--config module] [--sw-cache name] [--shell path]')

function mount() {
  const appDir = resolve(HOST, flags.app ?? 'app')
  const configModule = flags.config ?? '@/lib/acorn-pos'
  const problems = checkHostMounts(appDir, configModule)
  if (flags.check) {
    for (const p of problems) console.log(`${p.kind.padEnd(7)} app/${p.hostPath}`)
    console.log(problems.length ? `acorn-pos mount --check: ${problems.length} problem(s)` : `acorn-pos mount --check: ${ROUTE_MANIFEST.length} routes mounted, nothing unknown`)
    process.exit(problems.length ? 1 : 0)
  }
  let written = 0
  for (const p of problems) {
    if (p.kind === 'unknown') { console.log(`unknown  app/${p.hostPath}  (not in the manifest; move it out of the module-owned path)`); continue }
    if (p.kind === 'drift' && !flags.force) { console.log(`drift    app/${p.hostPath}  (edited by hand; --force overwrites)`); continue }
    const file = join(appDir, p.hostPath)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, mountFileSource(p.entry, configModule))
    console.log(`${p.kind === 'missing' ? 'wrote  ' : 'rewrote'}  app/${p.hostPath}`)
    written++
  }
  const left = checkHostMounts(appDir, configModule)
  console.log(`acorn-pos mount: ${written} file(s) written, ${left.length} problem(s) left`)
  process.exit(left.length ? 1 : 0)
}

function swVars() {
  const src = existsSync(join(HOST, 'lib/acorn-pos.ts')) ? readFileSync(join(HOST, 'lib/acorn-pos.ts'), 'utf8') : ''
  const swCacheName = flags['sw-cache'] ?? /swCacheName:\s*'([^']+)'/.exec(src)?.[1]
  const shell       = flags.shell       ?? /home:\s*'([^']+)'/.exec(src)?.[1]
  if (!swCacheName || !shell) fail('cannot read brand.swCacheName / paths.home from lib/acorn-pos.ts — pass --sw-cache and --shell')
  return { swCacheName, shell }
}

function sync() {
  const pkgMig  = join(PKG, 'supabase', 'migrations')
  const hostMig = join(HOST, 'supabase', 'migrations')
  const tpl     = join(PKG, 'assets', 'sw.js')
  const hostSw  = join(HOST, 'public', 'sw.js')
  const vars    = swVars()
  const problems = [
    ...checkMigrationsSynced(pkgMig, existsSync(hostMig) ? hostMig : join(HOST, 'supabase', '__none__')).map(p => ({ ...p, file: `supabase/migrations/${p.file}` })),
    ...checkServiceWorkerSynced(tpl, hostSw, vars).map(p => ({ ...p, file: 'public/sw.js' })),
  ]
  if (flags.check) {
    for (const p of problems) console.log(`${p.kind.padEnd(7)} ${p.file}`)
    console.log(problems.length ? `acorn-pos sync --check: ${problems.length} problem(s)` : 'acorn-pos sync --check: migrations and service worker in sync')
    process.exit(problems.length ? 1 : 0)
  }
  mkdirSync(hostMig, { recursive: true })
  for (const name of readdirSync(pkgMig).filter(n => n.endsWith('.sql')).sort()) {
    writeFileSync(join(hostMig, name), readFileSync(join(pkgMig, name)))
  }
  mkdirSync(dirname(hostSw), { recursive: true })
  writeFileSync(hostSw, renderServiceWorker(readFileSync(tpl, 'utf8'), vars))
  console.log(`acorn-pos sync: migrations copied to supabase/migrations/, public/sw.js rendered (${vars.swCacheName}, shell ${vars.shell})`)
}

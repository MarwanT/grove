#!/usr/bin/env node
/**
 * acorn-pos — keeps a host in sync with the package (docs/mount-manifest.md).
 *
 *   acorn-pos mount [--check] [--force] [--app app] [--config @/lib/acorn-pos]
 *       Writes the host's route files from the manifest (two lines each), skipping the
 *       entries acorn-pos.json excludes. --check only reports: missing, drifted, unknown
 *       files under a module-owned API path, or a generated file at an excluded path.
 *       A drifted file is not overwritten without --force.
 *
 *   acorn-pos sync [--check] [--sw-cache name] [--shell /pos]
 *       Copies the baseline migrations into supabase/migrations/ (byte-identical) and
 *       renders assets/sw.js into public/sw.js. The cache name defaults to what
 *       lib/acorn-pos.ts declares (read textually: brand.swCacheName); the shell to
 *       acorn-pos.json's swShell, else paths.home. A pre-baseline host history is
 *       an error unless acorn-pos.json allows it. NOTE: `sync --shell` is the service
 *       worker's OFFLINE shell; `render --shell` below is paths.home (the manifest's
 *       start_url and the scripts' shell) — two different pages for a host like Mallool.
 *
 *   acorn-pos render [--app-name DoubleJ] [--slug doublej] [--env-prefix DOUBLEJ] [--tag-prefix doublej-v]
 *                    [--prod-ref X] [--dev-ref Y] [--time-zone Asia/Beirut] [--mode explicit]
 *                    [--no-bootstrap] [--no-reset-sql]
 *       Renders the host templates: scripts/* (always rewritten — they are artifacts,
 *       customised through env), and, only when absent, lib/acorn-pos.ts,
 *       public/manifest.json, public/_headers and the host-bootstrap migration.
 *       Defaults come from lib/acorn-pos.ts when it exists. Without --prod-ref/--dev-ref
 *       the scripts carry TODO_ refs and refuse to run until re-rendered; a local dev
 *       stack is --dev-ref 127.0.0.1. --no-bootstrap for a host that had `profiles`
 *       before the module; --no-reset-sql for a host with its own wider reset script.
 *
 * Runs from the host directory. Exit 1 on any problem in --check mode.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { register } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// The checks live in TypeScript (src/testing/checks.ts) so the vitest assertions and this
// CLI share them. The hooks strip the types themselves (so the package works from a host's
// node_modules — see ts-resolve-hooks.mjs); `stripTypeScriptTypes` prints an experimental
// warning once per process, so re-run with it silenced (and, on a Node that keeps type
// stripping behind a flag, with that flag).
const QUIET = '--disable-warning=ExperimentalWarning'
if (!process.execArgv.includes(QUIET)) {
  const flags = process.features?.typescript ? [QUIET] : [QUIET, '--experimental-strip-types']
  const r = spawnSync(process.execPath, [...flags, ...process.argv.slice(1)], { stdio: 'inherit' })
  process.exit(r.status ?? 1)
}
register('./ts-resolve-hooks.mjs', import.meta.url)

const { ROUTE_MANIFEST, mountFileSource } = await import('../src/manifest.ts')
const { checkHostMounts, checkMigrationsSynced, checkServiceWorkerSynced, renderServiceWorker } = await import('../src/testing/checks.ts')
const { readHostConfig } = await import('../src/testing/hostConfig.ts')

const PKG  = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const HOST = process.cwd()
// The host's optional acorn-pos.json: excluded manifest entries, the service worker's
// shell, the pre-baseline history switch. Invalid → refuse every command.
let hostConfig
try { hostConfig = readHostConfig(HOST) } catch (e) { fail(e.message) }

const [cmd, ...rest] = process.argv.slice(2)
const BOOLEAN_FLAGS = new Set(['check', 'force', 'no-bootstrap', 'no-reset-sql'])
const FLAGS_BY_COMMAND = {
  mount:  ['check', 'force', 'app', 'config'],
  sync:   ['check', 'sw-cache', 'shell'],
  render: ['app-name', 'slug', 'env-prefix', 'tag-prefix', 'prod-ref', 'dev-ref', 'time-zone', 'mode', 'shell', 'no-bootstrap', 'no-reset-sql'],
}
const flags = {}
for (let i = 0; i < rest.length; i++) {
  const a = rest[i]
  if (!a.startsWith('--')) fail(`unexpected argument ${a}`)
  const key = a.slice(2)
  if (FLAGS_BY_COMMAND[cmd] && !FLAGS_BY_COMMAND[cmd].includes(key)) fail(`--${key} is not a flag of \`${cmd}\` (accepted: ${FLAGS_BY_COMMAND[cmd].map(f => '--' + f).join(' ')})`)
  if (BOOLEAN_FLAGS.has(key)) flags[key] = true
  else flags[key] = rest[++i] ?? fail(`--${key} needs a value`)
}

function fail(msg) { console.error(`acorn-pos: ${msg}`); process.exit(1) }

if (cmd === 'mount') mount()
else if (cmd === 'sync') sync()
else if (cmd === 'render') render()
else fail('usage: acorn-pos <mount|sync|render> [--check] [--force] … (see the header of bin/acorn-pos.mjs)')

function mount() {
  const appDir = resolve(HOST, flags.app ?? 'app')
  const configModule = flags.config ?? '@/lib/acorn-pos'
  const { exclude } = hostConfig
  const mounted = ROUTE_MANIFEST.length - exclude.length
  const summary = exclude.length ? `${mounted} routes mounted, ${exclude.length} excluded by acorn-pos.json, nothing unknown` : `${mounted} routes mounted, nothing unknown`
  const problems = checkHostMounts(appDir, configModule, exclude)
  if (flags.check) {
    for (const p of problems) console.log(`${p.kind.padEnd(8)} app/${p.hostPath}`)
    console.log(problems.length ? `acorn-pos mount --check: ${problems.length} problem(s)` : `acorn-pos mount --check: ${summary}`)
    process.exit(problems.length ? 1 : 0)
  }
  let written = 0
  for (const p of problems) {
    if (p.kind === 'unknown')  { console.log(`unknown   app/${p.hostPath}  (not in the manifest; move it out of the module-owned path)`); continue }
    if (p.kind === 'excluded') { console.log(`excluded  app/${p.hostPath}  (a generated mount file at a path acorn-pos.json excludes; delete it or drop the exclusion)`); continue }
    if (p.kind === 'drift' && !flags.force) { console.log(`drift     app/${p.hostPath}  (edited by hand; --force overwrites)`); continue }
    const file = join(appDir, p.hostPath)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, mountFileSource(p.entry, configModule))
    console.log(`${p.kind === 'missing' ? 'wrote   ' : 'rewrote '}  app/${p.hostPath}`)
    written++
  }
  const left = checkHostMounts(appDir, configModule, exclude)
  console.log(`acorn-pos mount: ${written} file(s) written, ${left.length} problem(s) left`)
  process.exit(left.length ? 1 : 0)
}

// The shell: --shell, else acorn-pos.json's swShell, else paths.home read textually.
function swVars() {
  const src = existsSync(join(HOST, 'lib/acorn-pos.ts')) ? readFileSync(join(HOST, 'lib/acorn-pos.ts'), 'utf8') : ''
  const swCacheName = flags['sw-cache'] ?? /swCacheName:\s*'([^']+)'/.exec(src)?.[1]
  const shell       = flags.shell ?? hostConfig.swShell ?? /home:\s*'([^']+)'/.exec(src)?.[1]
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
    ...checkMigrationsSynced(pkgMig, existsSync(hostMig) ? hostMig : join(HOST, 'supabase', '__none__'), hostConfig.preBaselineMigrations).map(p => ({ ...p, file: `supabase/migrations/${p.file}` })),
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

function hostConfigValues() {
  const file = join(HOST, 'lib/acorn-pos.ts')
  const src = existsSync(file) ? readFileSync(file, 'utf8') : ''
  const pick = (re) => re.exec(src)?.[1]
  return {
    appName:  flags['app-name'] ?? pick(/brand:\s*\{[^}]*\bname:\s*'([^']+)'/),
    slug:     flags.slug         ?? pick(/swCacheName:\s*'([^']+)'/),
    shell:    flags.shell        ?? pick(/home:\s*'([^']+)'/) ?? '/pos',
    timeZone: flags['time-zone'] ?? pick(/timeZone:\s*'([^']+)'/) ?? 'Asia/Beirut',
    mode:     flags.mode         ?? pick(/mode:\s*'([^']+)'/) ?? 'calendar',
  }
}

function render() {
  const v = hostConfigValues()
  if (!v.appName || !v.slug) fail('cannot read brand.name / brand.swCacheName from lib/acorn-pos.ts — pass --app-name and --slug')
  const vars = {
    __APP_NAME__: v.appName, __SLUG__: v.slug, __SHELL__: v.shell,
    __ENV_PREFIX__: flags['env-prefix'] ?? v.slug.toUpperCase().replace(/[^A-Z0-9]/g, '_'),
    __PROD_REF__: flags['prod-ref'] ?? 'TODO_PROD_REF', __DEV_REF__: flags['dev-ref'] ?? 'TODO_DEV_REF',
    __TIME_ZONE__: v.timeZone, __BUSINESS_DAY_MODE__: v.mode,
    __HOST_DIR__: HOST, __HOME__: process.env.HOME ?? '~',
    __TAG_PREFIX__: flags['tag-prefix'] ?? `${v.slug}-v`,
  }
  const fill = (text) => Object.entries(vars).reduce((t, [k, val]) => t.replaceAll(k, val), text)
  const tpl = join(PKG, 'templates')
  const write = (from, to, { always }) => {
    const target = join(HOST, to)
    if (!always && existsSync(target)) { console.log(`kept     ${to}  (exists — host-owned)`); return }
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, fill(readFileSync(join(tpl, from), 'utf8')))
    console.log(`${always ? 'rendered' : 'created '} ${to}`)
  }
  // Scripts are artefacts and are always rewritten. A host with its own wider reset
  // script (Mallool wipes orders and bakes too) passes --no-reset-sql.
  for (const name of readdirSync(join(tpl, 'scripts'))) {
    if (name === 'reset-pos-data.sql' && flags['no-reset-sql']) { console.log('skipped  scripts/reset-pos-data.sql  (--no-reset-sql)'); continue }
    write(`scripts/${name}`, `scripts/${fill(name)}`, { always: true })
  }
  write('lib/acorn-pos.example.ts', 'lib/acorn-pos.ts', { always: false })
  write('wrangler.jsonc', 'wrangler.jsonc', { always: false })
  write('public/manifest.json', 'public/manifest.json', { always: false })
  write('public/_headers', 'public/_headers', { always: false })
  // The bootstrap creates `profiles`, its trigger and the role type; a host that had them
  // before the module (Mallool) passes --no-bootstrap and writes the settings row itself.
  const migDir = join(HOST, 'supabase', 'migrations')
  const hasBootstrap = existsSync(migDir) && readdirSync(migDir).some(n => n.endsWith('_host_bootstrap.sql'))
  if (flags['no-bootstrap']) console.log('skipped  supabase/migrations/*_host_bootstrap.sql  (--no-bootstrap)')
  else if (hasBootstrap) console.log('kept     supabase/migrations/*_host_bootstrap.sql  (exists — host-owned)')
  else {
    // After the baseline, whatever the clock says: the bootstrap writes the settings row
    // the baseline creates, and Supabase applies migrations in filename order.
    const latest = readdirSync(join(PKG, 'supabase', 'migrations')).filter(n => n.endsWith('.sql')).sort().at(-1).slice(0, 14)
    const now = new Date().toISOString().replace(/\D/g, '').slice(0, 14)
    const stamp = now > latest ? now : String(BigInt(latest) + 1n)
    write('supabase/host-bootstrap.sql', `supabase/migrations/${stamp}_host_bootstrap.sql`, { always: true })
  }
  if (vars.__PROD_REF__.startsWith('TODO_') || vars.__DEV_REF__.startsWith('TODO_')) {
    console.log('note: rendered without --prod-ref / --dev-ref — the scripts refuse to run until re-rendered with the project refs')
  }
}

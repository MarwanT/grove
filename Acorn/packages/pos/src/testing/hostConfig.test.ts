// acorn-pos.json: exclusions, the service-worker shell, the pre-baseline history switch.
// Bites: (1) exclude an entry and leave its generated mount file → `excluded`; (2) a host
// route at an excluded API path is not `unknown`; (3) an unknown id or key is refused;
// (4) `preBaselineMigrations: 'allow'` silences the order rule and nothing else.
import { describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { ROUTE_MANIFEST, mountFileSource } from '../manifest'
import { checkHostMounts, checkMigrationsSynced } from './checks'
import { parseHostConfig, readHostConfig, DEFAULT_HOST_CONFIG } from './hostConfig'

const entry = (module: string) => ROUTE_MANIFEST.find(e => e.module === module)!

function withTemp<T>(fn: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), 'acorn-pos-host-'))
  try { return fn(dir) } finally { rmSync(dir, { recursive: true, force: true }) }
}

function mountAll(appDir: string, except: string[] = []) {
  for (const e of ROUTE_MANIFEST) {
    if (except.includes(e.module)) continue
    const f = join(appDir, e.hostPath)
    mkdirSync(dirname(f), { recursive: true })
    writeFileSync(f, mountFileSource(e))
  }
}

describe('acorn-pos.json', () => {
  it('is optional and defaults to mounting everything', () => {
    withTemp(dir => expect(readHostConfig(dir)).toEqual(DEFAULT_HOST_CONFIG))
  })

  it('refuses an unknown module id, an unknown key, a bad shell and a bad switch, naming each', () => {
    const err = () => parseHostConfig(JSON.stringify({ exclude: ['pages/nope'], extra: 1, swShell: 'pos', preBaselineMigrations: 'maybe' }))
    expect(err).toThrow(/pages\/nope/)
    expect(err).toThrow(/unknown key "extra"/)
    expect(err).toThrow(/"swShell"/)
    expect(err).toThrow(/"preBaselineMigrations"/)
    expect(() => parseHostConfig('{')).toThrow(/not valid JSON/)
    expect(() => parseHostConfig(JSON.stringify({ exclude: ['pages/stats', 'pages/stats'] }))).toThrow(/more than once/)
    expect(() => parseHostConfig('[]')).toThrow(/JSON object/)
  })

  it('accepts the Mallool shape', () => {
    const cfg = parseHostConfig(JSON.stringify({
      exclude: ['pages/overview', 'pages/stats', 'pages/products', 'pages/products-new', 'pages/products-edit', 'api/products/index', 'api/products/by-id'],
      swShell: '/pos',
      preBaselineMigrations: 'allow',
    }))
    expect(cfg.exclude).toHaveLength(7)
    expect(cfg.swShell).toBe('/pos')
    expect(cfg.preBaselineMigrations).toBe('allow')
  })
})

describe('checkHostMounts with exclusions', () => {
  it('reports a generated mount file at an excluded path as `excluded`, and an absent one as nothing', () => {
    withTemp(dir => {
      mountAll(dir)
      const withFile = checkHostMounts(dir, undefined, ['pages/stats'])
      expect(withFile).toEqual([{ kind: 'excluded', hostPath: entry('pages/stats').hostPath, entry: entry('pages/stats') }])
      rmSync(join(dir, entry('pages/stats').hostPath))
      expect(checkHostMounts(dir, undefined, ['pages/stats'])).toEqual([])
      // Without the exclusion the same absence is `missing`.
      expect(checkHostMounts(dir).map(p => p.kind)).toEqual(['missing'])
    })
  })

  it('lets a host keep its own file at an excluded path, including a route under a module-owned API dir', () => {
    withTemp(dir => {
      mountAll(dir, ['pages/overview', 'api/products/index', 'api/products/by-id'])
      mkdirSync(dirname(join(dir, entry('pages/overview').hostPath)), { recursive: true })
      writeFileSync(join(dir, entry('pages/overview').hostPath), 'export default function Overview() { return null }\n')
      mkdirSync(join(dir, 'api', 'products', '[id]'), { recursive: true })
      writeFileSync(join(dir, 'api', 'products', 'route.ts'), 'export async function POST() {}\n')
      writeFileSync(join(dir, 'api', 'products', '[id]', 'route.ts'), 'export async function PATCH() {}\n')
      expect(checkHostMounts(dir, undefined, ['pages/overview', 'api/products/index', 'api/products/by-id'])).toEqual([])
      // Without the exclusion those same files are drift (page) and drift (routes at manifest paths).
      expect(checkHostMounts(dir).map(p => p.kind).sort()).toEqual(['drift', 'drift', 'drift'])
      // A route the manifest never names stays unknown even under exclusions.
      writeFileSync(join(dir, 'api', 'products', 'extra.ts'), '')
      mkdirSync(join(dir, 'api', 'products', 'bulk'))
      writeFileSync(join(dir, 'api', 'products', 'bulk', 'route.ts'), '')
      expect(checkHostMounts(dir, undefined, ['pages/overview', 'api/products/index', 'api/products/by-id'])).toEqual([{ kind: 'unknown', hostPath: 'api/products/bulk/route.ts' }])
    })
  })
})

describe('checkMigrationsSynced with a pre-baseline history', () => {
  it('skips only the order rule under `allow`', () => {
    withTemp(dir => {
      const pkg = join(dir, 'pkg'); const host = join(dir, 'host')
      mkdirSync(pkg); mkdirSync(host)
      writeFileSync(join(pkg, '20260909000001_acorn_pos_baseline_tables.sql'), 'select 1;')
      writeFileSync(join(host, '20260909000001_acorn_pos_baseline_tables.sql'), 'select 1;')
      writeFileSync(join(host, '20260520000000_ancient.sql'), 'select 0;')
      expect(checkMigrationsSynced(pkg, host)).toEqual([{ kind: 'order', file: '20260520000000_ancient.sql' }])
      expect(checkMigrationsSynced(pkg, host, 'allow')).toEqual([])
      writeFileSync(join(host, '20260909000001_acorn_pos_baseline_tables.sql'), 'select 2;')
      expect(checkMigrationsSynced(pkg, host, 'allow')).toEqual([{ kind: 'drift', file: '20260909000001_acorn_pos_baseline_tables.sql' }])
    })
  })
})

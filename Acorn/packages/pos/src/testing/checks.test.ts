import { describe, expect, it } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { ROUTE_MANIFEST, mountFileSource } from '../manifest'
import { checkHostMounts, checkMigrationsSynced, checkServiceWorkerSynced, readMiddlewareMatcher, renderServiceWorker } from './checks'

function scratchHost(): string {
  const root = mkdtempSync(join(tmpdir(), 'acorn-pos-host-'))
  for (const e of ROUTE_MANIFEST) {
    const f = join(root, 'app', e.hostPath)
    mkdirSync(dirname(f), { recursive: true })
    writeFileSync(f, mountFileSource(e))
  }
  return root
}

describe('checkHostMounts', () => {
  it('passes a host generated from the manifest', () => {
    const root = scratchHost()
    expect(checkHostMounts(join(root, 'app'))).toEqual([])
    rmSync(root, { recursive: true })
  })
  it('names a missing, a drifted and an unknown file', () => {
    const root = scratchHost()
    rmSync(join(root, 'app', 'api/sales/route.ts'))
    writeFileSync(join(root, 'app', '(pos)/pos/page.tsx'), '// edited\n')
    mkdirSync(join(root, 'app', 'api/products/import'), { recursive: true })
    writeFileSync(join(root, 'app', 'api/products/import/route.ts'), 'export const POST = () => null\n')
    // A host route OUTSIDE the module-owned paths is nobody's business.
    mkdirSync(join(root, 'app', 'api/receipts'), { recursive: true })
    writeFileSync(join(root, 'app', 'api/receipts/route.ts'), 'export const GET = () => null\n')
    const problems = checkHostMounts(join(root, 'app')).map(p => `${p.kind} ${p.hostPath}`).sort()
    expect(problems).toEqual([
      'drift (pos)/pos/page.tsx',
      'missing api/sales/route.ts',
      'unknown api/products/import/route.ts',
    ])
    rmSync(root, { recursive: true })
  })
})

describe('checkMigrationsSynced / checkServiceWorkerSynced', () => {
  it('reports a missing and a drifted copy', () => {
    const root = mkdtempSync(join(tmpdir(), 'acorn-pos-sync-'))
    mkdirSync(join(root, 'pkg')); mkdirSync(join(root, 'host'))
    writeFileSync(join(root, 'pkg', '1_a.sql'), 'select 1;\n')
    writeFileSync(join(root, 'pkg', '2_b.sql'), 'select 2;\n')
    writeFileSync(join(root, 'host', '1_a.sql'), 'select 1;\n')
    expect(checkMigrationsSynced(join(root, 'pkg'), join(root, 'host'))).toEqual([{ kind: 'missing', file: '2_b.sql' }])
    writeFileSync(join(root, 'host', '2_b.sql'), 'select 2; -- edited\n')
    expect(checkMigrationsSynced(join(root, 'pkg'), join(root, 'host'))).toEqual([{ kind: 'drift', file: '2_b.sql' }])

    writeFileSync(join(root, 'sw.tpl.js'), "const C = '__ACORN_SW_CACHE__-v4'; cache.match('__ACORN_SW_SHELL__')\n")
    expect(renderServiceWorker("'__ACORN_SW_CACHE__' '__ACORN_SW_SHELL__'", { swCacheName: 'x', shell: '/pos' })).toBe("'x' '/pos'")
    const vars = { swCacheName: 'doublej', shell: '/pos' }
    expect(checkServiceWorkerSynced(join(root, 'sw.tpl.js'), join(root, 'sw.js'), vars)[0]?.kind).toBe('missing')
    writeFileSync(join(root, 'sw.js'), "const C = 'doublej-v4'; cache.match('/pos')\n")
    expect(checkServiceWorkerSynced(join(root, 'sw.tpl.js'), join(root, 'sw.js'), vars)).toEqual([])
    writeFileSync(join(root, 'sw.js'), "const C = 'mallool-v4'; cache.match('/pos')\n")
    expect(checkServiceWorkerSynced(join(root, 'sw.tpl.js'), join(root, 'sw.js'), vars)[0]?.kind).toBe('drift')
    rmSync(root, { recursive: true })
  })
})

describe('readMiddlewareMatcher', () => {
  it('reads the literal array, single or double quoted', () => {
    expect(readMiddlewareMatcher("export const config = {\n  matcher: ['/((?!_next).*)', \"/api/:path*\"],\n}\n"))
      .toEqual(['/((?!_next).*)', '/api/:path*'])
    expect(readMiddlewareMatcher('export const config = { matcher: MIDDLEWARE_MATCHER }')).toBeNull()   // not a literal: Next could not read it either
    expect(readMiddlewareMatcher('export default function () {}')).toBeNull()
  })
})

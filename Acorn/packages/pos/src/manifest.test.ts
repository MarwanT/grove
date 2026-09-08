import { describe, expect, it } from 'vitest'
import { readdirSync, statSync, readFileSync } from 'node:fs'
import { join, dirname, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ROUTE_MANIFEST } from './manifest'

const SRC = dirname(fileURLToPath(import.meta.url))

function files(dir: string, acc: string[] = []): string[] {
  for (const e of readdirSync(dir)) {
    const f = join(dir, e)
    if (statSync(f).isDirectory()) files(f, acc)
    else if (/\.(ts|tsx)$/.test(e) && !/\.test\.tsx?$/.test(e)) acc.push(f)
  }
  return acc
}

describe('route manifest', () => {
  it('names every page and route-handler module the package ships, and nothing else', () => {
    const shipped = new Set([
      ...files(join(SRC, 'pages')).map(f => 'pages/' + relative(join(SRC, 'pages'), f).replace(/\.tsx$/, '')),
      ...files(join(SRC, 'api')).map(f => 'api/' + relative(join(SRC, 'api'), f).replace(/\.ts$/, '')),
    ])
    const listed = new Set(ROUTE_MANIFEST.map(e => e.module))
    expect([...shipped].filter(m => !listed.has(m)), 'shipped but not in the manifest').toEqual([])
    expect([...listed].filter(m => !shipped.has(m)), 'in the manifest but not shipped').toEqual([])
  })

  it('lists exports each module actually has', () => {
    for (const e of ROUTE_MANIFEST) {
      const file = join(SRC, e.module + (e.module.startsWith('pages/') ? '.tsx' : '.ts'))
      const body = readFileSync(file, 'utf8')
      for (const name of e.exports) {
        const has = name === 'default'
          ? /export default /.test(body)
          : new RegExp(`export (?:const|async function|function) ${name}\\b`).test(body)
        expect(has, `${e.module} does not export ${name}`).toBe(true)
      }
    }
  })

  it('uses host paths Next recognises', () => {
    for (const e of ROUTE_MANIFEST) {
      expect(e.hostPath.endsWith('page.tsx') || e.hostPath.endsWith('route.ts'), e.hostPath).toBe(true)
      expect(e.exports.length).toBeGreaterThan(0)
    }
  })
})

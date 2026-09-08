import { describe, it, expect } from 'vitest'
import { ESLint } from 'eslint'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * Pins the four-layer rules by reading the COMPUTED ESLint config for a representative
 * file per layer. In flat config, two objects that set the same rule id for the same
 * files REPLACE each other rather than merge — Mallool once lost its "domain must not
 * import UI" ban that way and only this kind of test caught it.
 */
const cwd = path.dirname(fileURLToPath(import.meta.url)) + '/..'

async function rulesFor(file: string) {
  const eslint = new ESLint({ cwd })
  const cfg = await eslint.calculateConfigForFile(file)
  const ri = cfg.rules?.['no-restricted-imports'] as [string, { patterns?: { group: string[] }[] }] | undefined
  const rp = cfg.rules?.['import/no-restricted-paths'] as [string, { zones?: { from: string }[] }] | undefined
  return {
    bannedGroups: ri?.[1]?.patterns?.flatMap(p => p.group) ?? [],
    bannedFrom:   rp?.[1]?.zones?.map(z => z.from) ?? [],
  }
}

describe('layer boundaries (computed config)', () => {
  it('keeps core framework-free and off every other layer', async () => {
    const r = await rulesFor('src/core/tabs/totals.ts')
    for (const g of ['react', 'next', 'next/*', 'server-only', '**/server/**', '**/api/**', '**/react/**', '**/pages/**']) {
      expect(r.bannedGroups, g).toContain(g)
    }
    for (const f of ['src/server', 'src/api', 'src/react', 'src/pages']) expect(r.bannedFrom).toContain(f)
  })

  it('keeps server and api off the React layer and pages', async () => {
    for (const file of ['src/server/index.ts', 'src/api/tabs/index.ts']) {
      const r = await rulesFor(file)
      for (const g of ['**/react/**', '**/pages/**']) expect(r.bannedGroups, `${file} ${g}`).toContain(g)
      for (const f of ['src/react', 'src/pages']) expect(r.bannedFrom, `${file} ${f}`).toContain(f)
    }
  })

  it('keeps the React layer off server, api, pages and the server-only Next entry points', async () => {
    const r = await rulesFor('src/react/index.ts')
    for (const g of ['**/server/**', '**/api/**', '**/pages/**', 'next/headers', 'next/server', 'server-only']) {
      expect(r.bannedGroups, g).toContain(g)
    }
    for (const f of ['src/server', 'src/api', 'src/pages']) expect(r.bannedFrom).toContain(f)
  })
})

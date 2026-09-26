// The CLI must run from a host's `node_modules` — where a host outside the Grove workspace
// installs the package from a tarball. Node refuses to strip types under `node_modules`
// (ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING), so `bin/ts-resolve-hooks.mjs` strips them
// itself. Bite: delete the `load` hook and this test fails with that code.
import { describe, expect, it } from 'vitest'
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const PACKAGE_ROOT = dirname(dirname(fileURLToPath(import.meta.url)))

const HOST_CONFIG = `import { configureAcornPos } from '@acorn/pos/server'
export const acornPos = configureAcornPos({
  brand: { name: 'Spike', swCacheName: 'spike' },
  paths: { home: '/pos', login: '/login' },
})
`

describe('the acorn-pos CLI installed under node_modules', () => {
  it('mounts and checks a host from node_modules/@acorn/pos', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'acorn-pos-nm-'))
    try {
      const installed = join(tmp, 'node_modules', '@acorn', 'pos')
      mkdirSync(installed, { recursive: true })
      for (const entry of ['package.json', 'bin', 'src', 'supabase', 'assets', 'templates']) {
        cpSync(join(PACKAGE_ROOT, entry), join(installed, entry), { recursive: true })
      }
      mkdirSync(join(tmp, 'lib'), { recursive: true })
      writeFileSync(join(tmp, 'lib', 'acorn-pos.ts'), HOST_CONFIG)

      const run = (...args: string[]) =>
        spawnSync(process.execPath, [join(installed, 'bin', 'acorn-pos.mjs'), ...args], { cwd: tmp, encoding: 'utf8' })

      const mount = run('mount')
      expect(mount.stderr).not.toContain('ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING')
      expect(mount.status, mount.stderr + mount.stdout).toBe(0)
      expect(mount.stdout).toMatch(/29 file\(s\) written/)

      const check = run('mount', '--check')
      expect(check.status, check.stderr + check.stdout).toBe(0)
      expect(check.stdout).toMatch(/29 routes mounted/)
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })
})

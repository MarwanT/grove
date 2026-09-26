// The CLI must run from a host's `node_modules` — where a host outside the Grove workspace
// installs the package from a tarball. Node refuses to strip types under `node_modules`
// (ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING), so `bin/ts-resolve-hooks.mjs` strips them
// itself. The package is installed the real way — `npm pack` then extract — so a `files`
// regression (a directory the CLI needs dropped from the tarball) fails here too.
// Bite: delete the `load` hook and this test fails with that code.
import { describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ROUTE_MANIFEST } from './manifest'

const PACKAGE_ROOT = dirname(dirname(fileURLToPath(import.meta.url)))

const HOST_CONFIG = `import { configureAcornPos } from '@acorn/pos/server'
export const acornPos = configureAcornPos({
  brand: { name: 'Spike', swCacheName: 'spike' },
  paths: { home: '/pos', login: '/login' },
})
`

describe('the acorn-pos CLI installed under node_modules', () => {
  it('mounts and checks a host from node_modules/@acorn/pos, installed from npm pack', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'acorn-pos-nm-'))
    try {
      const pack = spawnSync('npm', ['pack', '--pack-destination', tmp, '--ignore-scripts'], { cwd: PACKAGE_ROOT, encoding: 'utf8' })
      expect(pack.status, pack.stderr).toBe(0)
      const tgz = readdirSync(tmp).find(n => n.endsWith('.tgz'))!
      expect(tgz).toBeDefined()
      const scope = join(tmp, 'node_modules', '@acorn')
      mkdirSync(scope, { recursive: true })
      const untar = spawnSync('tar', ['-xzf', join(tmp, tgz), '-C', scope], { encoding: 'utf8' })
      expect(untar.status, untar.stderr).toBe(0)
      renameSync(join(scope, 'package'), join(scope, 'pos'))   // npm pack's top-level dir is `package/`
      const installed = join(scope, 'pos')

      mkdirSync(join(tmp, 'lib'), { recursive: true })
      writeFileSync(join(tmp, 'lib', 'acorn-pos.ts'), HOST_CONFIG)

      const run = (...args: string[]) =>
        spawnSync(process.execPath, [join(installed, 'bin', 'acorn-pos.mjs'), ...args], { cwd: tmp, encoding: 'utf8' })

      const mount = run('mount')
      expect(mount.stderr).not.toContain('ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING')
      expect(mount.status, mount.stderr + mount.stdout).toBe(0)
      expect(mount.stdout).toContain(`${ROUTE_MANIFEST.length} file(s) written`)

      const check = run('mount', '--check')
      expect(check.status, check.stderr + check.stdout).toBe(0)
      expect(check.stdout).toContain(`${ROUTE_MANIFEST.length} routes mounted`)
      expect(check.stderr).not.toContain('ExperimentalWarning')
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  }, 60_000)
})

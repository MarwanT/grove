import { defineConfig } from 'vitest/config'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const rootDir = path.dirname(fileURLToPath(import.meta.url))

/**
 * Host-side tests: the Acorn POS contract checks (mount manifest, migrations, service
 * worker, middleware matcher) and any host-only logic. `passWithNoTests` keeps the
 * suite green if every host test is ever removed.
 */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.{ts,tsx}', 'app/**/*.test.{ts,tsx}', 'components/**/*.test.{ts,tsx}', 'lib/**/*.test.{ts,tsx}'],
    passWithNoTests: true,
  },
  resolve: {
    alias: {
      '@': rootDir,
      // The real package throws outside a Server Components runtime; the contract test
      // imports lib/acorn-pos only for its brand and paths.
      'server-only': path.join(rootDir, 'tests/stubs/server-only.ts'),
    },
  },
})

import { defineConfig } from 'vitest/config'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const rootDir = path.dirname(fileURLToPath(import.meta.url))

/**
 * Host-side tests: the Acorn POS contract checks (mount manifest, migrations, service
 * worker, middleware matcher) and any host-only logic. `passWithNoTests` covers the
 * window before the contract test lands (Stage 1 commit 15).
 */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.{ts,tsx}', 'app/**/*.test.{ts,tsx}', 'components/**/*.test.{ts,tsx}', 'lib/**/*.test.{ts,tsx}'],
    passWithNoTests: true,
  },
  resolve: {
    alias: { '@': rootDir },
  },
})

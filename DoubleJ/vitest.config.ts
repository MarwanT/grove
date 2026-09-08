import { defineConfig } from 'vitest/config'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const rootDir = path.dirname(fileURLToPath(import.meta.url))

/**
 * Unit tests for the pure domain logic (cost engine, BOM cycles, demand-line
 * folding, sync classification). Node environment — nothing here needs a DOM or
 * a database. `@/*` mirrors the tsconfig path alias.
 */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['lib/**/*.test.ts', 'app/**/*.test.ts', 'components/**/*.test.ts'],
  },
  resolve: {
    alias: { '@': rootDir },
  },
})

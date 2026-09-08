import { defineConfig } from 'vitest/config'

/**
 * Node environment, no alias: the package uses relative imports only (a `@/` alias
 * would pass here and fail in a host's `next build`, which resolves aliases from the
 * host's tsconfig). `.test.tsx` is included on purpose — Mallool's config matched
 * `.test.ts` only, which silently skips a component test.
 */
export default defineConfig({
  test: { environment: 'node', include: ['src/**/*.test.{ts,tsx}'] },
})

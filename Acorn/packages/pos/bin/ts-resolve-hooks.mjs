/**
 * Module resolution hook for the CLI only: lets Node's type stripping load the package's
 * TypeScript (src/manifest.ts, src/testing/checks.ts) through its ordinary extension-less
 * relative imports. Node strips types but resolves nothing for you, and writing `.ts`
 * extensions in the sources would force every host's tsconfig to allow them.
 */
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export async function resolve(specifier, context, next) {
  if ((specifier.startsWith('./') || specifier.startsWith('../')) && context.parentURL?.startsWith('file:')
      && !/\.[a-z]+$/i.test(specifier)) {
    const base = new URL(specifier, context.parentURL).href
    for (const suffix of ['.ts', '.tsx', '/index.ts']) {
      if (existsSync(fileURLToPath(base + suffix))) return next(base + suffix, context)
    }
  }
  return next(specifier, context)
}

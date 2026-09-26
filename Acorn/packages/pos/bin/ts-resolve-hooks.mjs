/**
 * Module hooks for the CLI only: let the package's TypeScript (src/manifest.ts,
 * src/testing/checks.ts) load through its ordinary extension-less relative imports.
 *
 * `resolve` adds the extension Node's type stripping needs but does not guess. `load`
 * strips the types itself: Node refuses to strip a `.ts` file that lives under
 * `node_modules` (ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING), which is exactly where a
 * host outside the Grove workspace installs this package from a tarball. Only `.ts` is
 * handled — the CLI loads no `.tsx`, and the erasable-syntax rules of `stripTypeScriptTypes`
 * (no enums, namespaces or parameter properties) already hold for the files it loads.
 */
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import * as nodeModule from 'node:module'
import { fileURLToPath } from 'node:url'

// `stripTypeScriptTypes` exists from Node 22.13 (the CLI's floor; package.json engines).
const stripTypeScriptTypes = nodeModule.stripTypeScriptTypes
if (typeof stripTypeScriptTypes !== 'function') {
  throw new Error(`acorn-pos needs Node >= 22.13 (stripTypeScriptTypes); this is ${process.version}`)
}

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

export async function load(url, context, next) {
  if (url.startsWith('file:') && url.endsWith('.ts')) {
    const source = await readFile(fileURLToPath(url), 'utf8')
    return { format: 'module', shortCircuit: true, source: stripTypeScriptTypes(source, { mode: 'strip' }) }
  }
  return next(url, context)
}

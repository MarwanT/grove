import 'server-only'

/**
 * The host's configuration of the module, held in a process-wide singleton. The host's
 * `lib/acorn-pos.ts` calls `configureAcornPos` at module top level and every generated
 * mount file imports that module for its side effect, so each route's module graph
 * initialises the config before any package server code runs. Grows into the full
 * `AcornPosConfig` in the config-seam commit.
 */
export type AcornPosConfig = {
  brand: { name: string }
  /** Where a guard sends people: `home` after a refused page, `login` after sign-out. */
  paths: { home: string; login: string }
}

const KEY = Symbol.for('acorn-pos.config')
type WithConfig = typeof globalThis & { [KEY]?: AcornPosConfig }

export function configureAcornPos(config: AcornPosConfig): void {
  ;(globalThis as WithConfig)[KEY] = config
}

export function getAcornPos(): AcornPosConfig {
  const c = (globalThis as WithConfig)[KEY]
  if (!c) {
    throw new Error(
      'ACORN_POS_UNCONFIGURED: import the host lib/acorn-pos module before any @acorn/pos server code.',
    )
  }
  return c
}

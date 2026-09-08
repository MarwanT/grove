import 'server-only'
import type { AcornPosConfig, ClientConfig } from '../core/config'
import { createBusinessCalendar, type BusinessCalendar } from '../core/calendar'

export type { AcornPosConfig, ClientConfig } from '../core/config'

/** The config as the server layer uses it: what the host gave, plus the derived pieces. */
export type ResolvedAcornPos = AcornPosConfig & {
  calendar: BusinessCalendar
  /** The serialisable subset the host passes into `<AcornPosProviders config>`. */
  clientConfig: ClientConfig
}

/**
 * The host's configuration of the module, held in a process-wide singleton. The host's
 * `lib/acorn-pos.ts` calls `configureAcornPos` at module top level and every generated
 * mount file imports that module for its side effect, so each route's module graph
 * initialises the config before any package server code runs. Keyed on a global symbol
 * so hot reloads do not create a second copy.
 */
const KEY = Symbol.for('acorn-pos.config')
type WithConfig = typeof globalThis & { [KEY]?: ResolvedAcornPos }

export function configureAcornPos(config: AcornPosConfig): ResolvedAcornPos {
  const idbName = config.brand.idbName ?? `${config.brand.swCacheName}-pos`
  const resolved: ResolvedAcornPos = {
    ...config,
    calendar: createBusinessCalendar(config.timeZone),
    clientConfig: {
      brand: { name: config.brand.name, idbName },
      timeZone: config.timeZone,
      currencies: config.currencies,
      paths: config.paths,
      businessDay: config.businessDay,
    },
  }
  ;(globalThis as WithConfig)[KEY] = resolved
  return resolved
}

export function getAcornPos(): ResolvedAcornPos {
  const c = (globalThis as WithConfig)[KEY]
  if (!c) {
    throw new Error(
      'ACORN_POS_UNCONFIGURED: import the host lib/acorn-pos module before any @acorn/pos server code.',
    )
  }
  return c
}

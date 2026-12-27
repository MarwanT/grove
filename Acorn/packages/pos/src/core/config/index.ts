import type { CostPort } from '../products/costPort'

/** Tender currencies the POS knows. USD is canonical everywhere; LBP is the optional second. */
export type Currency = 'usd' | 'lbp'

export type CurrencyConfig = {
  primary: 'usd'
  /** Present when the till takes a second currency (Lebanon: LBP). Absent hides every LBP field. */
  secondary?: {
    code: 'lbp'; label: string
    /** The smallest amount the till deals in, in LBP. Each LBP payment (and its tip) is taken
     *  and recorded to the nearest multiple. Absent = whole pounds. Must equal
     *  `acorn_pos_settings.lbp_cash_step`: the SQL row rounds the ledger, this drives copy. */
    cashStep?: number
  }
}

/** `calendar`: a business day is the local calendar date. `explicit`: a day is open until closed. */
export type BusinessDayMode = 'calendar' | 'explicit'

/** Where the host keeps application roles. Defaults to the `profiles` bootstrap template. */
export type RolesSource = { table: string; idColumn: string; roleColumn: string }
export const DEFAULT_ROLES_SOURCE: RolesSource = { table: 'profiles', idColumn: 'id', roleColumn: 'role' }

/** A host's stock port: on-hand and reserved units for the products it tracks. Products absent
 *  from the map are not tracked and never trigger the oversell warning. */
export type StockPort = (
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sb: any, productIds: readonly string[],
) => Promise<Map<string, { onHand: number; reserved: number }>>

/** The serialisable part of the config, passed from the host's root layout into the client. */
export type ClientConfig = {
  brand: { name: string; idbName: string }
  timeZone: string
  currencies: CurrencyConfig
  paths: { home: string; login: string }
  businessDay: { mode: BusinessDayMode }
}

/** The whole host configuration of Acorn POS. */
export type AcornPosConfig = {
  brand: { name: string; swCacheName: string; idbName?: string }
  timeZone: string
  currencies: CurrencyConfig
  paths: { home: string; login: string }
  auth: { rolesSource?: RolesSource }
  businessDay: { mode: BusinessDayMode }
  ports: { cost: CostPort; stock?: StockPort }
}

export const DEFAULT_CLIENT_CONFIG: ClientConfig = {
  brand: { name: 'Acorn POS', idbName: 'acorn-pos' },
  timeZone: 'Asia/Beirut',
  currencies: { primary: 'usd', secondary: { code: 'lbp', label: 'LL' } },
  paths: { home: '/pos', login: '/login' },
  businessDay: { mode: 'calendar' },
}

let current: ClientConfig | null = null

/** Set by `AcornPosProviders` synchronously during its render, before any child effect runs. */
export function setClientConfig(config: ClientConfig): void { current = config }

/** The client config, or the documented default when no provider has set one (tests, tools). */
export function getClientConfig(): ClientConfig { return current ?? DEFAULT_CLIENT_CONFIG }

export function hasSecondaryCurrency(c: Pick<ClientConfig, 'currencies'>): boolean {
  return c.currencies.secondary != null
}

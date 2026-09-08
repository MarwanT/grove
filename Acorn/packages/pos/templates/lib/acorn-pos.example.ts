import { configureAcornPos } from '@acorn/pos/server'
import { columnCostPort } from '@acorn/pos/core/products'

/**
 * The host's Acorn POS configuration — imported for its side effect by every mounted
 * route file (`import '@/lib/acorn-pos'`) and read by the root layout for the client
 * subset (`<AcornPosProviders config={acornPos.clientConfig}>`). See docs/contract.md.
 */
export const acornPos = configureAcornPos({
  brand:      { name: '__APP_NAME__', swCacheName: '__SLUG__', idbName: '__SLUG__-pos' },
  timeZone:   '__TIME_ZONE__',
  currencies: { primary: 'usd', secondary: { code: 'lbp', label: 'LL' } },
  paths:      { home: '__SHELL__', login: '/login' },
  auth:       { rolesSource: { table: 'profiles', idColumn: 'id', roleColumn: 'role' } },
  businessDay: { mode: '__BUSINESS_DAY_MODE__' },
  ports:      { cost: columnCostPort('unit_cost_usd') },
})

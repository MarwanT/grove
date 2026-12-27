import { configureAcornPos } from '@acorn/pos/server'
import { columnCostPort } from '@acorn/pos/core/products'

/**
 * DoubleJ's configuration of Acorn POS. Imported for its side effect by every mount
 * file under app/, so the config exists before any package server code runs.
 *
 * `idbName` and `swCacheName` are sticky: every till's offline queue and installed
 * service worker are bound to them. `businessDay.mode` must match the
 * `acorn_pos_settings` row the host bootstrap SQL sets, and `cashStep` its
 * `lbp_cash_step` (20260909000004 and 20261227000002 under supabase/migrations).
 */
export const acornPos = configureAcornPos({
  brand:       { name: 'DoubleJ', swCacheName: 'doublej', idbName: 'doublej-pos' },
  timeZone:    'Asia/Beirut',
  currencies:  { primary: 'usd', secondary: { code: 'lbp', label: 'LL', cashStep: 1000 } },
  paths:       { home: '/pos', login: '/login' },
  auth:        { rolesSource: { table: 'profiles', idColumn: 'id', roleColumn: 'role' } },
  businessDay: { mode: 'explicit' },
  ports:       { cost: columnCostPort('unit_cost_usd') },
})

import { expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { acornPos } from '@/lib/acorn-pos'

/** The till shows `cashStep`; the ledger rounds by the SQL row. Apart, the drawer never balances. */
it('the LBP cash step in the config equals the one the host migration sets', () => {
  const sql = readFileSync(new URL('../supabase/migrations/20261227000002_host_lbp_cash_step.sql', import.meta.url), 'utf8')
  const step = Number(/set lbp_cash_step = (\d+)/.exec(sql)?.[1])
  expect(acornPos.currencies.secondary?.cashStep).toBe(step)
})

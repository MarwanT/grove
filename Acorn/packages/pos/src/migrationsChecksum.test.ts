import { describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'supabase', 'migrations')

/**
 * The shipped baseline is pinned byte for byte. A migration that has been applied to a
 * live database must never change under it; a new change is a NEW file. Regenerate on
 * purpose with `shasum -a 256 *.sql > CHECKSUMS` in supabase/migrations — and only for a
 * file no database has applied yet.
 */
describe('baseline migrations', () => {
  const pinned = new Map(
    readFileSync(join(DIR, 'CHECKSUMS'), 'utf8').trim().split('\n')
      .map(l => l.trim().split(/\s+/)).map(([sum, name]) => [name, sum] as const),
  )
  const shipped = readdirSync(DIR).filter(n => n.endsWith('.sql')).sort()

  it('pins every shipped file, and only shipped files', () => {
    expect([...pinned.keys()].sort()).toEqual(shipped)
  })

  for (const name of shipped) {
    it(`${name} matches its checksum`, () => {
      const sum = createHash('sha256').update(readFileSync(join(DIR, name))).digest('hex')
      expect(sum, `${name} changed — a shipped migration is immutable; add a new file`).toBe(pinned.get(name))
    })
  }

  it('ships the three baseline files followed by the post-baseline module migrations', () => {
    expect(shipped).toEqual([
      '20260909000001_acorn_pos_baseline_tables.sql',
      '20260909000002_acorn_pos_baseline_functions.sql',
      '20260909000003_acorn_pos_baseline_triggers_defaults_grants.sql',
      '20260915000001_acorn_pos_lbp_whole_pounds.sql',
      '20261227000001_acorn_pos_lbp_cash_step.sql',
    ])
  })
})

import { describe, it, expect } from 'vitest'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { ESLint } from 'eslint'

/**
 * The architecture rules in eslint.config.mjs are only real if the COMPUTED config still
 * carries them. Asserting on the source would not have caught what happened here: a second
 * config object was added for `lib/api/**` that also listed `lib/domain/**`, and because flat
 * config REPLACES rather than merges when two entries set the same rule id for the same files,
 * it silently deleted Rule 1's "domain must not import UI" ban. The source looked correct the
 * whole time; only `--print-config` showed the loss.
 *
 * So this reads the merged result, via the same API that backs `eslint --print-config`.
 */
const cwd = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

async function rulesFor(file: string) {
  const config = await new ESLint({ cwd }).calculateConfigForFile(path.join(cwd, file))
  const rules = (config as { rules?: Record<string, unknown> }).rules ?? {}
  const opts = (id: string) => {
    const v = rules[id]
    return (Array.isArray(v) ? v[1] : undefined) as
      | { patterns?: { group?: string[] }[]; zones?: { from?: string }[] }
      | undefined
  }
  const imports = opts('no-restricted-imports')
  const paths = opts('import/no-restricted-paths')
  return {
    /** Every glob banned by the pattern-based rule, flattened. */
    bannedGroups: (imports?.patterns ?? []).flatMap(p => p.group ?? []),
    /** Every `from` banned by the path-based rule (catches relative escape hatches). */
    bannedFrom: (paths?.zones ?? []).map(z => z.from),
  }
}

describe('inward-only import boundaries', () => {
  it('keeps the domain spine off both features AND UI', async () => {
    const { bannedGroups, bannedFrom } = await rulesFor('lib/domain/tabs/totals.ts')
    // The features half survived the regression; the UI half is the half that vanished.
    expect(bannedGroups).toContain('@/lib/features/**')
    expect(bannedGroups).toContain('@/app/**')
    expect(bannedGroups).toContain('@/components/**')
    expect(bannedFrom).toContain('lib/features')
    expect(bannedFrom).toContain('app')
    expect(bannedFrom).toContain('components')
  })

  it('keeps lib/api off features', async () => {
    const { bannedGroups, bannedFrom } = await rulesFor('lib/api/client.ts')
    expect(bannedGroups).toContain('@/lib/features/**')
    expect(bannedFrom).toContain('lib/features')
  })

  it('keeps the loose shared modules off features', async () => {
    // lib/utils.ts and its neighbours were outside every boundary rule and could have
    // repeated lib/api/client.ts's inversion uncaught.
    const { bannedGroups, bannedFrom } = await rulesFor('lib/utils.ts')
    expect(bannedGroups).toContain('@/lib/features/**')
    expect(bannedFrom).toContain('lib/features')
  })

  it('keeps the shared DIRECTORIES off features too', async () => {
    // Round 13: the first version of the shared-infra block enumerated "lib/api/**" and
    // "lib/*.ts" by hand, which is single-level — lib/queries, lib/services, lib/validators,
    // lib/hooks and lib/auth were outside every boundary rule, and a file there importing
    // lib/features linted clean. Two representatives stand in for the set.
    for (const f of ['lib/queries/reference.ts', 'lib/auth/roles.ts']) {
      const { bannedGroups, bannedFrom } = await rulesFor(f)
      expect(bannedGroups, f).toContain('@/lib/features/**')
      expect(bannedFrom, f).toContain('lib/features')
    }
  })
})

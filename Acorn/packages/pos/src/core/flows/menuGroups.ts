export type SectionRef = { id: string; name: string; sort_order: number }

/**
 * Group menu items by their section, ordered by the section list's own order
 * (listMenuSections already sorts by sort_order, so a section's index is its rank).
 * An item with no section — or one pointing at an archived/unknown section absent
 * from `sections` — falls into a trailing "Other" bucket. Empty buckets never
 * appear. Pure + deterministic so it unit-tests and drives the POS grid.
 */
export function groupBySection<T extends { section_id: string | null }>(
  items: T[],
  sections: SectionRef[],
): [string, T[]][] {
  const rankById = new Map(sections.map((s, i) => [s.id, i]))
  const nameById = new Map(sections.map(s => [s.id, s.name]))
  const OTHER = 'Other'

  const buckets = new Map<string, T[]>()   // key: a known section id, or '' for Other
  for (const it of items) {
    const key = it.section_id && nameById.has(it.section_id) ? it.section_id : ''
    if (!buckets.has(key)) buckets.set(key, [])
    buckets.get(key)!.push(it)
  }

  return [...buckets.entries()]
    .map(([key, its]) => ({
      label: key === '' ? OTHER : (nameById.get(key) ?? OTHER),
      rank:  key === '' ? Number.MAX_SAFE_INTEGER : (rankById.get(key) ?? Number.MAX_SAFE_INTEGER),
      items: its,
    }))
    .sort((a, b) => a.rank - b.rank || a.label.localeCompare(b.label))
    .map(g => [g.label, g.items] as [string, T[]])
}

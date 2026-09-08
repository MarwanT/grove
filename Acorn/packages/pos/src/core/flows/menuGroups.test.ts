import { describe, it, expect } from 'vitest'
import { groupBySection, type SectionRef } from './menuGroups'

const sections: SectionRef[] = [
  { id: 'sand', name: 'Sandwiches', sort_order: 10 },
  { id: 'pizza', name: 'Pizzas', sort_order: 20 },
  { id: 'loaf', name: 'Loaves', sort_order: 110 },
]
const p = (id: string, section_id: string | null) => ({ id, section_id })

describe('groupBySection', () => {
  it('orders groups by the section list order, not by section_id', () => {
    const groups = groupBySection([p('a', 'loaf'), p('b', 'sand'), p('c', 'pizza')], sections)
    expect(groups.map(([label]) => label)).toEqual(['Sandwiches', 'Pizzas', 'Loaves'])
  })

  it('buckets null-section items into a trailing "Other"', () => {
    const groups = groupBySection([p('a', null), p('b', 'sand')], sections)
    expect(groups.map(([label]) => label)).toEqual(['Sandwiches', 'Other'])
    expect(groups.find(([l]) => l === 'Other')![1].map(x => x.id)).toEqual(['a'])
  })

  it('treats an unknown/archived section id as Other', () => {
    const groups = groupBySection([p('a', 'archived-id'), p('b', 'pizza')], sections)
    expect(groups.map(([label]) => label)).toEqual(['Pizzas', 'Other'])
  })

  it('omits empty buckets and returns [] for no items', () => {
    expect(groupBySection([], sections)).toEqual([])
    const groups = groupBySection([p('a', 'sand')], sections)
    expect(groups).toHaveLength(1)
    expect(groups[0][0]).toBe('Sandwiches')
  })

  it('keeps multiple items within a section together', () => {
    const groups = groupBySection([p('a', 'sand'), p('b', 'sand'), p('c', 'pizza')], sections)
    expect(groups[0][1].map(x => x.id)).toEqual(['a', 'b'])
  })
})

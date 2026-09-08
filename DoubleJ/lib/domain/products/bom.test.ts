import { describe, it, expect } from 'vitest'
import { bomWouldCycle } from './bom'

const edges = (init: [string, string[]][] = []) => new Map<string, string[]>(init)

describe('bomWouldCycle', () => {
  it('is false for a simple non-looping child', () => {
    expect(bomWouldCycle(edges(), 'A', ['B'])).toBe(false)
  })

  it('is false when root has no product children', () => {
    expect(bomWouldCycle(edges(), 'A', [])).toBe(false)
  })

  it('flags direct self-reference', () => {
    expect(bomWouldCycle(edges(), 'A', ['A'])).toBe(true)
  })

  it('flags a two-hop cycle A→B→A', () => {
    expect(bomWouldCycle(edges([['B', ['A']]]), 'A', ['B'])).toBe(true)
  })

  it('flags a three-hop cycle A→B→C→A', () => {
    expect(bomWouldCycle(edges([['B', ['C']], ['C', ['A']]]), 'A', ['B'])).toBe(true)
  })

  it('allows a diamond (shared descendant, no cycle)', () => {
    expect(bomWouldCycle(edges([['B', ['D']], ['C', ['D']]]), 'A', ['B', 'C'])).toBe(false)
  })

  it('overwrites the root’s existing edges with the proposed set', () => {
    // A→A was recorded, but the new set (A→B) removes it → no longer a cycle.
    expect(bomWouldCycle(edges([['A', ['A']]]), 'A', ['B'])).toBe(false)
  })

  it('ignores an unrelated cycle elsewhere in the graph (terminates)', () => {
    expect(bomWouldCycle(edges([['X', ['Y']], ['Y', ['X']]]), 'A', ['B'])).toBe(false)
  })
})

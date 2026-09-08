import { describe, expect, it } from 'vitest'
import { ROUTE_MANIFEST } from './manifest'

describe('route manifest', () => {
  it('is well-formed', () => {
    for (const e of ROUTE_MANIFEST) {
      expect(e.hostPath.endsWith('page.tsx') || e.hostPath.endsWith('route.ts')).toBe(true)
      expect(e.exports.length).toBeGreaterThan(0)
    }
  })
})

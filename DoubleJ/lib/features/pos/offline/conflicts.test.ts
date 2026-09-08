import { describe, it, expect } from 'vitest'
import { isCloseConflict, CLOSED_ELSEWHERE } from './conflicts'
import type { LocalTab } from './types'

const tab = (over: Partial<LocalTab>): LocalTab => ({
  id: 't', label: 'Table 1', status: 'closed', note: null, saleId: null,
  openedAt: '2026-08-04T10:00:00.000Z', closedAt: '2026-08-04T10:05:00.000Z', items: [],
  checkout: null, sync: 'clean', attempts: 0, lastError: CLOSED_ELSEWHERE,
  updatedAt: '2026-08-04T10:05:00.000Z',
  ...over,
})

describe('isCloseConflict', () => {
  it('flags a closed + clean tab carrying the sentinel', () => {
    expect(isCloseConflict(tab({}))).toBe(true)
  })
  it('ignores a normal closed tab (no sentinel)', () => {
    expect(isCloseConflict(tab({ lastError: null }))).toBe(false)
  })
  it('ignores a failed (poison) tab even with the sentinel', () => {
    expect(isCloseConflict(tab({ sync: 'failed' }))).toBe(false)
  })
  it('ignores an open tab', () => {
    expect(isCloseConflict(tab({ status: 'open' }))).toBe(false)
  })
})

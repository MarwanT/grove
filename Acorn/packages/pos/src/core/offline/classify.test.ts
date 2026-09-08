import { describe, it, expect } from 'vitest'
import { classifyStatus } from './sync'

describe('classifyStatus', () => {
  it('accepts 2xx', () => {
    for (const s of [200, 201, 204]) expect(classifyStatus(s, false)).toBe('ok')
  })

  it('retries a signed-out 401', () => {
    expect(classifyStatus(401, false)).toBe('retry')
  })

  it('lets a successful followed redirect (trailing-slash 308 → 200) count as ok', () => {
    expect(classifyStatus(200, true)).toBe('ok')
  })

  it('retries a redirected non-2xx (an auth bounce) rather than poisoning it', () => {
    expect(classifyStatus(403, true)).toBe('retry')
  })

  it('retries server + transient statuses', () => {
    for (const s of [500, 502, 503, 408, 429]) expect(classifyStatus(s, false)).toBe('retry')
  })

  it('poisons a genuine client error (bad payload)', () => {
    for (const s of [400, 403, 404, 409, 422]) expect(classifyStatus(s, false)).toBe('fail')
  })
})

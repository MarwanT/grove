/**
 * The gate's fail-closed race, with a REAL hanging read — an instantly-resolving mock
 * would prove nothing about the timeout branch (the round-24 stress test's vacuity
 * warning, verbatim). Fake timers drive the 8s; the cleared-timer assertion is the
 * no-leak property (one timer per tap, gone after the verdict either way).
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { attemptGate, GATE_FAIL_CLOSED_MSG } from './attemptGate'

vi.mock('@/lib/features/pos/offline/tabsStore', () => ({
  ATTEMPT_EDIT_MSG: 'msg',
  getLocal: vi.fn(() => new Promise(() => {})),   // a blocked upgrade: never resolves
}))

afterEach(() => vi.useRealTimers())

describe('attemptGate — the fail-closed race', () => {
  it('a hanging store read fails CLOSED at the timeout, and the timer does not leak', async () => {
    vi.useFakeTimers()
    const p = attemptGate('t1', 8000)
    expect(vi.getTimerCount()).toBe(1)
    await vi.advanceTimersByTimeAsync(8000)
    const g = await p
    expect(g).toEqual({ ok: false, message: GATE_FAIL_CLOSED_MSG })
    expect(vi.getTimerCount()).toBe(0)   // cleared — each tap owns exactly one timer
  })
})

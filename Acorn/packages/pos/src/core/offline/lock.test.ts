import { describe, it, expect, vi, afterEach } from 'vitest'
import { withDrainLock } from './lock'

/**
 * The drain's cross-tab single-flight.
 *
 * `ifAvailable: true` means a second tab SKIPS its pass rather than queueing — right for a
 * drain, where a second concurrent pass is redundant. A queueing variant briefly existed here
 * for the board's reconcile and was removed: holding this lock across the reconcile's fetch
 * deadlocked on a blocked IndexedDB upgrade, and blocked a user-initiated "Retry failed
 * tables" for the length of a network round trip. The reconcile uses a compare-and-swap now.
 */
function fakeLocks() {
  const held = new Set<string>()
  return {
    async request(name: string, opts: { ifAvailable?: boolean }, fn: (lock: unknown) => Promise<void>) {
      if (held.has(name) && opts.ifAvailable) return fn(null)
      held.add(name)
      try { return await fn({ name }) } finally { held.delete(name) }
    },
  }
}

afterEach(() => { vi.unstubAllGlobals() })

describe('withDrainLock', () => {
  it('skips its pass while another holder has the lock', async () => {
    vi.stubGlobal('navigator', { locks: fakeLocks() })
    const inner = vi.fn()
    await withDrainLock('L', async () => {
      await withDrainLock('L', async () => { inner() })   // second acquisition, same name
    })
    expect(inner).not.toHaveBeenCalled()
  })

  it('runs when the lock is free', async () => {
    vi.stubGlobal('navigator', { locks: fakeLocks() })
    const ran = vi.fn()
    await withDrainLock('L', async () => { ran() })
    expect(ran).toHaveBeenCalledOnce()
  })

  it('falls back to running directly where Web Locks is unavailable', async () => {
    vi.stubGlobal('navigator', {})
    const ran = vi.fn()
    await withDrainLock('L', async () => { ran() })
    expect(ran).toHaveBeenCalledOnce()
  })
})

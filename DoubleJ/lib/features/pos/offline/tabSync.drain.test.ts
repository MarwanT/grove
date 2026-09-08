import { describe, it, expect, vi } from 'vitest'

/**
 * The drain must resolve the DB handle BEFORE taking its cross-window Web Lock.
 *
 * The first getDB() can hang indefinitely on a blocked upgrade (another window holding the
 * previous DB_VERSION — routine right after a deploy). Awaited inside the lock, that is the
 * reconcile's round-11 deadlock relocated: the pass never returns, the lock is never
 * released, and the OTHER window — whose handle works fine — gets ifAvailable's null
 * forever. Sync dead in both windows.
 *
 * Module mocks, because the ordering is the whole assertion: a never-resolving getDB must
 * mean the lock is never even requested.
 */
vi.mock('./db', () => ({
  getDB: vi.fn(() => new Promise(() => {})),   // a blocked open: pending forever
  setOnDbBlocked: vi.fn(),
}))
vi.mock('./lock', () => ({
  TAB_SYNC_LOCK: 'mallool-tab-sync',
  withDrainLock: vi.fn(async (_name: string, fn: () => Promise<void>) => fn()),
}))

import { drainTabs } from './tabSync'
import { withDrainLock } from './lock'

describe('tab drain vs a blocked DB open', () => {
  it('never requests the cross-window lock while the DB open is still pending', async () => {
    void drainTabs()   // stalls on the mocked getDB — deliberately never settles
    await new Promise(r => setTimeout(r, 25))
    expect(withDrainLock).not.toHaveBeenCalled()
  })
})

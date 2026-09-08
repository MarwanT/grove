/**
 * The round-11 deadlock pin the sales drain never had: the DB handle must resolve
 * BEFORE the cross-window drain lock is requested. A blocked IndexedDB upgrade inside
 * the lock would strand it and starve the healthy window's drain too — sync dead in
 * both windows. Mirrors tabSync.drain.test.ts.
 */
import { describe, it, expect, vi } from 'vitest'

vi.mock('./db', () => ({
  getDB: vi.fn(() => new Promise(() => {})),   // a blocked upgrade: getDB never resolves
  setOnDbBlocked: vi.fn(),
}))
vi.mock('./lock', () => ({
  TAB_SYNC_LOCK: 'mallool-tab-sync',
  withDrainLock: vi.fn(async (_name: string, fn: () => Promise<void>) => fn()),
}))

import { drain } from './sync'
import { withDrainLock } from './lock'

describe('sales drain lock ordering', () => {
  it('a hanging getDB means the drain lock is NEVER requested', async () => {
    void drain()
    await new Promise(r => setTimeout(r, 25))
    expect(withDrainLock).not.toHaveBeenCalled()
  })
})

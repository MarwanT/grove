'use client'

import { createContext, useCallback, useContext } from 'react'
import { initTabSync, stopTabSync } from '@/lib/features/pos/offline/tabSync'
import { onTabsChange, pokeTabs, countBySync, countFailedByExit, listCloseConflicts } from '@/lib/features/pos/offline/tabsStore'
import type { TabConflict } from '@/lib/features/pos/offline/conflicts'
import { isOnline } from '@/lib/features/pos/offline/net'
import { useEngineState } from './useEngineState'

export type TabSyncState = {
  online: boolean
  /** dirty + syncing — tabs not yet accepted by the server. */
  queued: number
  /** every failed tab, whatever its exit — the pill's headline number. */
  failed: number
  /** failed AND retryable (open/void) — what the banner's Retry actually re-queues. */
  retryable: number
  /** failed AND closed — owned by the board's Needs-attention strip, not by Retry. */
  stuck: number
  /** Close conflicts, TOP-LEVEL on the state (consumers destructure the context value
   *  directly — a nested shape would silently read undefined). Rendered by SyncBanners. */
  conflicts: TabConflict[]
}

const EMPTY: TabSyncState = { online: true, queued: 0, failed: 0, retryable: 0, stuck: 0, conflicts: [] }
const TabSyncContext = createContext<TabSyncState>(EMPTY)

/** Live tab-sync status for the Tables pill (parallel to useOutbox). */
export function useTabSync(): TabSyncState {
  return useContext(TabSyncContext)
}

/**
 * Mounts the tab-sync engine once app-wide (so a dirty tab keeps syncing after the
 * seller navigates away from the board) and exposes live counts + a "didn't sync"
 * banner. Parallel to OutboxProvider — the sales queue is untouched. The board reads
 * IndexedDB directly, so no route refresh is needed here.
 */
export default function TabSyncProvider({ children }: { children: React.ReactNode }) {
  const read = useCallback(async () => {
    // Conflicts are derived from IndexedDB (durable across reloads) alongside the sync counts, and
    // both refresh off the same onTabsChange signal — markClosedElsewhere/clearConflict notify().
    const [dirty, syncing, byExit, conflicts] = await Promise.all([
      countBySync('dirty'),
      countBySync('syncing'),
      countFailedByExit(),
      listCloseConflicts(),
    ])
    return {
      online: isOnline(), queued: dirty + syncing,
      failed: byExit.retryable + byExit.stuck, retryable: byExit.retryable, stuck: byExit.stuck,
      conflicts,
    } as TabSyncState
  }, [])

  const state = useEngineState({
    init: initTabSync, stop: stopTabSync, subscribe: onTabsChange, poke: pokeTabs, read,
  }) ?? EMPTY

  // The banners themselves live in SyncBanners — ONE stacking shell for every fixed
  // bottom notice, instead of each provider hand-picking an offset (which collided).
  return (
    <TabSyncContext.Provider value={state}>
      {children}
    </TabSyncContext.Provider>
  )
}

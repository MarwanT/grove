'use client'

import type { ReactNode } from 'react'
import RegisterSW from './providers/RegisterSW'
import OutboxProvider from './providers/OutboxProvider'
import TabSyncProvider from './providers/TabSyncProvider'
import SyncBanners from './providers/SyncBanners'

/**
 * The POS runtime a host mounts once in its root layout: the service-worker
 * registration, the two offline drains (walk-in sales, table tabs) and the one
 * stacking shell for every fixed bottom sync notice — inside both providers so it can
 * read both contexts.
 */
export function AcornPosProviders({ children }: { children: ReactNode }) {
  return (
    <>
      <RegisterSW />
      <OutboxProvider>
        <TabSyncProvider>
          {children}
          <SyncBanners />
        </TabSyncProvider>
      </OutboxProvider>
    </>
  )
}

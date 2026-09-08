'use client'

import { createContext, useContext, useMemo, type ReactNode } from 'react'
import { setClientConfig, getClientConfig, type ClientConfig } from '../core/config'
import { createBusinessCalendar, type BusinessCalendar } from '../core/calendar'
import RegisterSW from './providers/RegisterSW'
import OutboxProvider from './providers/OutboxProvider'
import TabSyncProvider from './providers/TabSyncProvider'
import SyncBanners from './providers/SyncBanners'

export type AcornPosClient = ClientConfig & { calendar: BusinessCalendar }

const Ctx = createContext<AcornPosClient | null>(null)

/**
 * The POS runtime a host mounts once in its root layout: the client config, the
 * service-worker registration, the two offline drains (walk-in sales, table tabs) and
 * the one stacking shell for every fixed bottom sync notice — inside both providers so
 * it can read both contexts.
 *
 * The module-level client config is set synchronously during render, not in an effect:
 * children's effects run before the parent's, and the offline engine's first `getDB()`
 * happens in a child effect.
 */
export function AcornPosProviders({ config, children }: { config: ClientConfig; children: ReactNode }) {
  if (getClientConfig() !== config) setClientConfig(config)
  const value = useMemo<AcornPosClient>(() => ({ ...config, calendar: createBusinessCalendar(config.timeZone) }), [config])
  return (
    <Ctx.Provider value={value}>
      <RegisterSW />
      <OutboxProvider>
        <TabSyncProvider>
          {children}
          <SyncBanners />
        </TabSyncProvider>
      </OutboxProvider>
    </Ctx.Provider>
  )
}

/** The client config plus a calendar in the host's time zone. */
export function useAcornPos(): AcornPosClient {
  const c = useContext(Ctx)
  if (!c) throw new Error('ACORN_POS_PROVIDERS_MISSING: wrap the app in <AcornPosProviders config=…>.')
  return c
}

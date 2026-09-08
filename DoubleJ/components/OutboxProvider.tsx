'use client'

import { createContext, useCallback, useContext, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { initSync, stopSync, onOutboxChange, pokeOutbox } from '@/lib/features/pos/offline/sync'
import { countByStatus } from '@/lib/features/pos/offline/outbox'
import { isOnline } from '@/lib/features/pos/offline/net'
import { useEngineState } from './useEngineState'

export type OutboxState = {
  online: boolean
  /** pending + syncing — sales not yet accepted by the server. */
  queued: number
  /** poisoned rows (4xx) that need a human. */
  failed: number
}

const OutboxContext = createContext<OutboxState>({ online: true, queued: 0, failed: 0 })

/** Live outbox status for the POS pill. */
export function useOutbox(): OutboxState {
  return useContext(OutboxContext)
}

/**
 * Mounts the drain engine once for the whole app (so a queued sale keeps
 * syncing even after the cashier navigates away from /pos) and exposes live
 * counts. When the queue shrinks — i.e. a sale synced — it refreshes the
 * current route so the pool + stats catch up with the server.
 */
export default function OutboxProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter()
  const prevQueued = useRef(0)

  const read = useCallback(async (): Promise<OutboxState> => {
    const [pending, syncing, failed] = await Promise.all([
      countByStatus('pending'),
      countByStatus('syncing'),
      countByStatus('failed'),
    ])
    return { online: isOnline(), queued: pending + syncing, failed }
  }, [])

  const state = useEngineState({
    init: initSync, stop: stopSync, subscribe: onOutboxChange, poke: pokeOutbox, read,
  }) ?? { online: true, queued: 0, failed: 0 }

  // A shrinking queue means a sale just synced — refresh so pool + stats catch up.
  useEffect(() => {
    if (state.queued < prevQueued.current) router.refresh()
    prevQueued.current = state.queued
  }, [state.queued, router])

  // The sales attention pointer renders in SyncBanners' single stack — no more
  // per-provider offset picking (bottom-56 was itself a collision fix for bottom-20).
  return (
    <OutboxContext.Provider value={state}>
      {children}
    </OutboxContext.Provider>
  )
}

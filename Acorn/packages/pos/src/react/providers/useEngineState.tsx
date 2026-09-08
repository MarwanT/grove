'use client'

import { useCallback, useEffect, useState } from 'react'

/**
 * Shared provider plumbing for the two offline sync engines (sales outbox, tab sync):
 * mount the engine once app-wide, re-read state off the engine's change signal and the
 * window online/offline events, and prime the first read with `poke`. Both providers
 * used to duplicate this exact useEffect wiring; a fix to the subscription cleanup or
 * the connectivity listeners now lands in one place.
 *
 * Pass module-level functions (stable identities) — they land in the effect deps.
 */
export function useEngineState<T>(opts: {
  init: () => void
  stop: () => void
  subscribe: (fn: () => void) => () => void
  poke: () => void
  read: () => Promise<T>
}): T | undefined {
  const { init, stop, subscribe, poke, read } = opts
  const [state, setState] = useState<T>()

  const refresh = useCallback(async () => { setState(await read()) }, [read])

  useEffect(() => {
    init()
    // setState happens only inside these subscription callbacks (the sanctioned
    // pattern); poke() fires the change listener once to prime the counts.
    const off = subscribe(() => void refresh())
    const onConn = () => void refresh()
    window.addEventListener('online', onConn)
    window.addEventListener('offline', onConn)
    poke()
    return () => {
      off()
      window.removeEventListener('online', onConn)
      window.removeEventListener('offline', onConn)
      stop()
    }
  }, [init, stop, subscribe, poke, refresh])

  return state
}

/**
 * The red "N didn't sync — Retry" banner. NOT fixed-positioned itself: it renders
 * inside SyncBanners' single stacking shell — a fixed child would escape the flex
 * parent back to the viewport and re-create the hand-tuned bottom-* ladder this
 * component used to carry (whose slots collided twice).
 */
export function FailedSyncBanner({ count, noun, onRetry }: {
  count: number; noun: string; onRetry: () => void
}) {
  if (count === 0) return null
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl bg-red-600 px-4 py-2 text-sm text-white shadow-lg">
      <span>{count} {noun}{count === 1 ? '' : 's'} didn&rsquo;t sync.</span>
      <button onClick={onRetry} className="font-semibold underline">Retry</button>
    </div>
  )
}

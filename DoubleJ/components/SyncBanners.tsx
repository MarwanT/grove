'use client'

import { useEffect, useState } from 'react'
import { useTabSync } from './TabSyncProvider'
import { useOutbox } from './OutboxProvider'
import { FailedSyncBanner } from './useEngineState'
import { clearConflict } from '@/lib/features/pos/offline/tabsStore'
import { retryFailedTabsAndDrain } from '@/lib/features/pos/offline/tabSync'

/**
 * EVERY fixed bottom sync notice, in ONE stack — mounted once in the root layout
 * inside both providers. The alternative was the bottom-56/44/32/20 offset ladder the
 * providers used to hand-tune per banner, which collided twice (the sales banner sat
 * on the tabs pointer; the conflict list grew upward into the sales pointer's slot).
 * Offsets stop existing as a concept: the shell is the only fixed element, children
 * flow bottom-up (col-reverse keeps the first child nearest the nav, matching the old
 * visual order), and a new notice is a new child, not a new magic number.
 * pointer-events-none on the shell so the empty column never blocks taps; each child
 * opts back in.
 */
export default function SyncBanners() {
  const tabs = useTabSync()
  const sales = useOutbox()

  // Deploy-day signal (round 23 M9): sw.js does skipWaiting + clients.claim, so a
  // new worker takes over open pages IMMEDIATELY — `registration.waiting` never
  // exists to watch. The event that actually fires is `controllerchange`, and the
  // old app code keeps running until a reload; without this banner the first symptom
  // of a stale till was an unrecoverable-looking ChunkLoadError hours later.
  // The controller-at-mount capture is SYNCHRONOUS (before any await) and guards the
  // first-ever visit, where claim() fires the same event with nothing to update.
  // Owned edge: a page loaded moments after a deploy also gets one banner — its HTML
  // is already current (network-first), so the reload is redundant but the sentence
  // is true. Once per deploy per page; never on normal loads or dev HMR.
  const [updateReady, setUpdateReady] = useState(false)
  useEffect(() => {
    const sw = typeof navigator !== 'undefined' ? navigator.serviceWorker : undefined
    if (!sw) return
    const hadController = !!sw.controller
    const onChange = () => { if (hadController) setUpdateReady(true) }
    sw.addEventListener('controllerchange', onChange)
    return () => sw.removeEventListener('controllerchange', onChange)
  }, [])

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-20 z-50 flex max-h-[60vh] flex-col-reverse gap-2 overflow-y-auto">
      {tabs.stuck > 0 && (
        <div className="pointer-events-auto mx-auto w-full max-w-md px-4">
          <div className="rounded-xl bg-red-600 px-4 py-2 text-sm text-white shadow-lg">
            {tabs.stuck} bill{tabs.stuck === 1 ? '' : 's'} need{tabs.stuck === 1 ? 's' : ''} attention on the Tables board.
          </div>
        </div>
      )}
      {/* The Retry banner counts ONLY what Retry re-queues (retryable = open/void);
          closed bills belong to the strip above. */}
      {tabs.retryable > 0 && (
        <div className="pointer-events-auto mx-auto w-full max-w-md px-4">
          <FailedSyncBanner count={tabs.retryable} noun="table" onRetry={() => void retryFailedTabsAndDrain()} />
        </div>
      )}
      {tabs.conflicts.map(c => (
        <div key={c.id} className="pointer-events-auto mx-auto w-full max-w-md px-4">
          <div className="flex items-center justify-between gap-3 rounded-xl bg-amber-600 px-4 py-2 text-sm text-white shadow-lg">
            <span>“{c.label}” was checked out on another device — re-ring any items you added.</span>
            <button onClick={() => void clearConflict(c.id)} className="font-semibold underline shrink-0">Dismiss</button>
          </div>
        </div>
      ))}
      {/* An attention POINTER, not a Retry: a failed sale failed a definitive 4xx —
          the POS strip owns its per-row exits (Retry where it can help, confirmed
          Discard where it can't). */}
      {sales.failed > 0 && (
        <div className="pointer-events-auto mx-auto w-full max-w-md px-4">
          <div className="rounded-xl bg-red-600 px-4 py-2 text-sm text-white shadow-lg">
            {sales.failed} sale{sales.failed === 1 ? '' : 's'} need{sales.failed === 1 ? 's' : ''} attention on the POS.
          </div>
        </div>
      )}
      {updateReady && (
        <div className="pointer-events-auto mx-auto w-full max-w-md px-4">
          <div className="flex items-center justify-between gap-3 rounded-xl bg-stone-800 px-4 py-2 text-sm text-white shadow-lg">
            <span>App updated — reload for the latest version.</span>
            <button onClick={() => location.reload()} className="font-semibold underline shrink-0">Reload</button>
          </div>
        </div>
      )}
    </div>
  )
}

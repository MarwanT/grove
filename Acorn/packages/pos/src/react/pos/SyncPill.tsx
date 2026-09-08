'use client'

import { Wifi, WifiOff } from 'lucide-react'

/**
 * Connectivity + queue-depth pill shared by Quick sale and Tables so the two
 * read identically. `queued` = work not yet accepted by the server (outbox
 * sales, or unsynced tabs); `failed` = poisoned rows needing a human.
 */
export default function SyncPill({ online, queued, failed }: { online: boolean; queued: number; failed: number }) {
  return (
    <div className="flex items-center gap-2 text-xs">
      <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium ${
        online ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-100 text-amber-800'
      }`}>
        {online ? <Wifi size={12} /> : <WifiOff size={12} />}
        {online ? 'Online' : 'Offline'}
      </span>
      {queued > 0 && (
        <span className="rounded-full bg-stone-100 px-2 py-0.5 font-medium text-stone-600 tabular-nums">
          {queued} queued
        </span>
      )}
      {failed > 0 && (
        <span className="rounded-full bg-red-50 px-2 py-0.5 font-medium text-red-700 tabular-nums">
          {failed} failed
        </span>
      )}
    </div>
  )
}

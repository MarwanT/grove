'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { api } from '../../core/client'
import { useAcornPos } from '../providers'
import { cn } from '../cn'

const fieldCls = 'rounded-lg border border-stone-200 px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-amber-700'

/**
 * Edit the date of a recorded sale (quick sale or table). Delegates to amend_sale_date,
 * which re-dates the sale, its revenue + tip ledger, and — for a tab — the tab's close
 * day. Picking the same day is a no-op. A re-date sets the time to midday (the day is
 * what matters for grouping); the original clock time isn't preserved.
 */
export default function SaleDateEditor({
  saleId, occurredAt, businessDate, label = 'Edit date', className = '',
}: { saleId: string; occurredAt: string; businessDate?: string; label?: string; className?: string }) {
  const router = useRouter()
  const [editing, setEditing] = useState(false)
  const { calendar } = useAcornPos()
  const [day, setDay]     = useState('')
  const [busy, setBusy]   = useState(false)
  const [error, setError] = useState('')

  const current = businessDate ?? calendar.dayOf(occurredAt)

  async function save() {
    if (busy) return   // guard the Enter-key path
    if (!day || day === current) { setEditing(false); return }   // no change
    setBusy(true); setError('')
    const res = await api.sales.amendDate(saleId, calendar.middayUtcIso(day))
    setBusy(false)
    if (!res.ok) { setError(res.error ?? 'Could not save the date.'); return }
    setEditing(false)
    router.refresh()
  }

  if (!editing) return (
    <button
      onClick={() => { setDay(current); setEditing(true) }}
      className={cn('text-sm text-amber-800 hover:underline', className)}
    >
      {label}
    </button>
  )
  return (
    <span className={cn('inline-flex flex-wrap items-center gap-2', className)}>
      <input
        autoFocus type="date" value={day} max={calendar.today()}
        onChange={e => setDay(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter') void save(); if (e.key === 'Escape') setEditing(false) }}
        className={fieldCls}
      />
      <button onClick={() => void save()} disabled={busy} className="rounded-lg bg-emerald-700 px-3 py-1.5 text-sm font-medium text-white disabled:bg-stone-300">
        {busy ? 'Saving…' : 'Save'}
      </button>
      <button onClick={() => setEditing(false)} disabled={busy} className="text-sm text-stone-500">Cancel</button>
      {error && <span className="text-xs text-red-600">{error}</span>}
    </span>
  )
}

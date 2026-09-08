'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { AlertTriangle, Check } from 'lucide-react'
import { formatUSD, formatLbp } from '../../core/money'
import { useAcornPos } from '../providers'
import { useTabSync } from '../providers/TabSyncProvider'
import { useOutbox } from '../providers/OutboxProvider'
import { computeVariance, needsRate, requiresNote, type CashAmounts } from '../../core/ledger'

const inputClass =
  'w-full rounded-xl border border-stone-200 px-4 py-3 text-base bg-white ' +
  'focus:outline-none focus:ring-2 focus:ring-amber-700'

export default function DayCloseForm({
  businessDate,
  expected,
  openTabCount,
}: {
  businessDate: string
  expected: CashAmounts
  openTabCount: number
}) {
  const router = useRouter()
  const { currencies: { secondary } } = useAcornPos()
  // A tab checked out and drained entirely offline never blocks the close on the server (it
  // has no server row yet), so the device's own queues are the guard: nothing still syncing.
  const queued = useTabSync().queued + useOutbox().queued
  const fmtLbp = (n: number) => formatLbp(n, secondary?.label)
  const [countedUsd, setCountedUsd] = useState('')
  const [countedLbp, setCountedLbp] = useState('')
  const [rate, setRate] = useState('')
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const counted: CashAmounts = { usd: Number(countedUsd) || 0, lbp: Number(countedLbp) || 0 }
  const rateNum = Number(rate) || null
  const rateRequired = needsRate(counted, expected)

  // Previewed live so the drawer can be recounted *before* committing — a close that
  // surprises you afterwards is worth much less than one that lets you check.
  const variance = computeVariance(counted, expected, rateNum)
  const noteRequired = requiresNote(variance)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError('')

    if (rateRequired && (rateNum == null || rateNum <= 0)) {
      setError("Enter the day's USD/LBP rate — there's LBP cash to account for.")
      return
    }
    if (noteRequired && !note.trim()) {
      setError("The drawer doesn't balance — add a note explaining the difference.")
      return
    }

    setSaving(true)
    const res = await fetch('/api/day-closes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        businessDate,
        countedUsd: counted.usd,
        countedLbp: counted.lbp,
        usdLbpRate: rateNum ?? undefined,
        note: note.trim() || undefined,
      }),
    })
    const json = await res.json().catch(() => ({}))
    if (!res.ok) {
      setError(json.error ?? 'Could not close the day.')
      setSaving(false)
      return
    }
    router.refresh()
  }

  if (queued > 0) {
    return (
      <div className="rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 text-sm text-amber-900">
        <div className="flex items-start gap-2">
          <AlertTriangle size={18} className="shrink-0 mt-0.5" />
          <div>
            <p className="font-medium">{queued} item{queued === 1 ? '' : 's'} still syncing</p>
            <p className="mt-1">A sale this device has not sent yet is money the count would miss. Wait for the sync pill to clear, then close.</p>
          </div>
        </div>
      </div>
    )
  }

  if (openTabCount > 0) {
    return (
      <div className="rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 text-sm text-amber-900">
        <div className="flex items-start gap-2">
          <AlertTriangle size={18} className="shrink-0 mt-0.5" />
          <div>
            <p className="font-medium">
              {openTabCount} tab{openTabCount === 1 ? '' : 's'} still open
            </p>
            <p className="mt-1">
              An open tab is money neither collected nor in the drawer, so closing now
              would show a difference that isn&apos;t real. Close or void them first.
            </p>
          </div>
        </div>
      </div>
    )
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      <div className={secondary ? 'grid grid-cols-2 gap-3' : 'grid gap-3'}>
        <div>
          <label htmlFor="usd" className="block text-sm font-medium text-stone-700 mb-1">
            Counted USD
          </label>
          <input
            id="usd" type="number" inputMode="decimal" step="0.01" min="0"
            value={countedUsd} onChange={e => setCountedUsd(e.target.value)}
            className={inputClass} placeholder="0.00"
          />
          <p className="text-xs text-stone-400 mt-1">Expected {formatUSD(expected.usd)}</p>
        </div>
        {secondary && <div>
          <label htmlFor="lbp" className="block text-sm font-medium text-stone-700 mb-1">
            Counted {secondary.code.toUpperCase()}
          </label>
          <input
            id="lbp" type="number" inputMode="numeric" step="1000" min="0"
            value={countedLbp} onChange={e => setCountedLbp(e.target.value)}
            className={inputClass} placeholder="0"
          />
          <p className="text-xs text-stone-400 mt-1">Expected {fmtLbp(expected.lbp)}</p>
        </div>}
      </div>

      {rateRequired && (
        <div>
          <label htmlFor="rate" className="block text-sm font-medium text-stone-700 mb-1">
            Today&apos;s rate (LL per $)
          </label>
          <input
            id="rate" type="number" inputMode="numeric" step="100" min="1"
            value={rate} onChange={e => setRate(e.target.value)}
            className={inputClass} placeholder="90000"
          />
          <p className="text-xs text-stone-400 mt-1">
            Only used to show the difference in dollars — each currency is checked on its own.
          </p>
        </div>
      )}

      <VariancePanel variance={variance} fmtLbp={fmtLbp} showLbp={secondary != null} />

      <div>
        <label htmlFor="note" className="block text-sm font-medium text-stone-700 mb-1">
          Note {noteRequired && <span className="text-red-600">(required)</span>}
        </label>
        <textarea
          id="note" rows={2} value={note} onChange={e => setNote(e.target.value)}
          className={inputClass}
          placeholder={noteRequired ? 'What accounts for the difference?' : 'Optional'}
        />
      </div>

      {error && <p className="text-sm text-red-600 bg-red-50 rounded-lg px-3 py-2">{error}</p>}

      <button
        type="submit" disabled={saving}
        className="w-full rounded-xl bg-amber-800 text-white py-3 text-base font-medium disabled:opacity-50 active:bg-amber-900"
      >
        {saving ? 'Closing…' : 'Close the day'}
      </button>
    </form>
  )
}

/** Per-currency, because that is how the reconciliation actually works. */
function VariancePanel({ variance, fmtLbp, showLbp }: { variance: ReturnType<typeof computeVariance>; fmtLbp: (n: number) => string; showLbp: boolean }) {
  const balanced = variance.usd === 0 && variance.lbp === 0
  const sign = (n: number) => (n > 0 ? '+' : '')

  return (
    <div
      className={
        'rounded-xl px-4 py-3 text-sm ' +
        (balanced ? 'bg-emerald-50 text-emerald-900' : 'bg-amber-50 text-amber-900')
      }
    >
      {balanced ? (
        <p className="flex items-center gap-2 font-medium">
          <Check size={16} /> Balanced
        </p>
      ) : (
        <>
          <p className="font-medium mb-1">Difference</p>
          <div className="flex gap-4">
            <span>{sign(variance.usd)}{formatUSD(variance.usd)}</span>
            {showLbp && <span>{sign(variance.lbp)}{fmtLbp(variance.lbp)}</span>}
          </div>
          {variance.totalUsd !== 0 && (
            <p className="text-xs mt-1 opacity-75">
              ≈ {sign(variance.totalUsd)}{formatUSD(variance.totalUsd)} in total
            </p>
          )}
        </>
      )}
    </div>
  )
}

'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { RotateCcw } from 'lucide-react'
import { api } from '../../core/client'
import { formatUSD, formatLbp } from '../../core/money'
import { useAcornPos } from '../providers'
import { computeVariance, needsRate, requiresNote, type CashAmounts } from '../../core/ledger'

const inputClass =
  'w-full rounded-xl border border-stone-200 px-3 py-2 text-base bg-white ' +
  'focus:outline-none focus:ring-2 focus:ring-amber-700'

/**
 * Owner-only re-count of a day that is already closed.
 *
 * Collapsed by default: a close should feel settled, and re-counting is the exception,
 * not a routine edit. Expected is re-read server-side on submit, so this also repairs a
 * close that went stale after a sale changed.
 */
export default function RecountForm({
  dayCloseId,
  expected,
  currentUsd,
  currentLbp,
}: {
  dayCloseId: string
  expected: CashAmounts
  currentUsd: number
  currentLbp: number
}) {
  const router = useRouter()
  const { currencies: { secondary } } = useAcornPos()
  const fmtLbp = (n: number) => formatLbp(n, secondary?.label)
  const [open, setOpen] = useState(false)
  const [usd, setUsd] = useState(String(currentUsd))
  const [lbp, setLbp] = useState(String(currentLbp))
  const [rate, setRate] = useState('')
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const counted: CashAmounts = { usd: Number(usd) || 0, lbp: Number(lbp) || 0 }
  const rateNum = Number(rate) || null
  const rateRequired = needsRate(counted, expected)
  const variance = computeVariance(counted, expected, rateNum)
  const noteRequired = requiresNote(variance)

  async function submit() {
    setError('')
    if (rateRequired && (rateNum == null || rateNum <= 0)) {
      setError("Enter the day's USD/LBP rate — there's LBP cash to account for.")
      return
    }
    if (noteRequired && !note.trim()) {
      setError("The drawer still doesn't balance — add a note explaining the difference.")
      return
    }
    setSaving(true)
    const result = await api.dayCloses.amend(dayCloseId, {
      countedUsd: counted.usd,
      countedLbp: counted.lbp,
      usdLbpRate: rateNum ?? undefined,
      note: note.trim() || undefined,
    })
    setSaving(false)
    if (!result.ok) { setError(result.error); return }
    router.refresh()
  }

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1.5 text-sm text-stone-500 underline"
      >
        <RotateCcw size={14} /> Re-count this day
      </button>
    )
  }

  return (
    <div className="space-y-3 border-t border-stone-100 pt-3">
      <p className="text-sm font-medium text-stone-700">Re-count</p>
      <p className="text-xs text-stone-500">
        Replaces the recorded count and clears any sign-off. Expected is re-read from the
        ledger, so this also fixes a close that went stale.
      </p>

      <div className={secondary ? 'grid grid-cols-2 gap-2' : 'grid gap-2'}>
        <label className="block">
          <span className="text-xs text-stone-500">Counted USD</span>
          <input type="number" inputMode="decimal" step="0.01" min="0"
            value={usd} onChange={e => setUsd(e.target.value)} className={inputClass} />
          <span className="text-xs text-stone-400">Expected {formatUSD(expected.usd)}</span>
        </label>
        {secondary && <label className="block">
          <span className="text-xs text-stone-500">Counted {secondary.code.toUpperCase()}</span>
          <input type="number" inputMode="numeric" step="1000" min="0"
            value={lbp} onChange={e => setLbp(e.target.value)} className={inputClass} />
          <span className="text-xs text-stone-400">Expected {fmtLbp(expected.lbp)}</span>
        </label>}
      </div>

      {rateRequired && (
        <label className="block">
          <span className="text-xs text-stone-500">Rate (LL per $)</span>
          <input type="number" inputMode="numeric" step="100" min="1"
            value={rate} onChange={e => setRate(e.target.value)} className={inputClass}
            placeholder="90000" />
        </label>
      )}

      <p className={`text-sm rounded-lg px-3 py-2 ${
        variance.usd === 0 && variance.lbp === 0
          ? 'bg-emerald-50 text-emerald-900' : 'bg-amber-50 text-amber-900'}`}>
        {variance.usd === 0 && variance.lbp === 0
          ? 'Balanced'
          : `Difference ${formatUSD(variance.usd)}${secondary ? ` · ${fmtLbp(variance.lbp)}` : ''}`}
      </p>

      <label className="block">
        <span className="text-xs text-stone-500">
          Note {noteRequired && <span className="text-red-600">(required)</span>}
        </span>
        <textarea rows={2} value={note} onChange={e => setNote(e.target.value)}
          className={inputClass} placeholder="Why the count changed" />
      </label>

      {error && <p className="text-sm text-red-600 bg-red-50 rounded-lg px-3 py-2">{error}</p>}

      <div className="flex gap-2">
        <button onClick={submit} disabled={saving}
          className="flex-1 rounded-xl bg-amber-800 text-white py-2 text-sm font-medium disabled:opacity-50">
          {saving ? 'Saving…' : 'Save re-count'}
        </button>
        <button onClick={() => setOpen(false)} disabled={saving}
          className="px-4 rounded-xl border border-stone-200 text-stone-600 text-sm">
          Cancel
        </button>
      </div>
    </div>
  )
}

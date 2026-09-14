'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Check, Undo2 } from 'lucide-react'
import { api } from '../../core/client'

/**
 * The owner's sign-off on a close ("cashier closes, owner reviews"). Rendered only for
 * owners — the route refuses everyone else — and toggles: a review can be withdrawn.
 * Mallool never rendered this control, so the endpoint went unused; DoubleJ's posture
 * needs it on the screen.
 */
export default function ReviewButton({ id, reviewed }: { id: string; reviewed: boolean }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function toggle() {
    setBusy(true); setError('')
    const res = await api.dayCloses.review(id, !reviewed)
    if (!res.ok) { setError(res.error); setBusy(false); return }
    router.refresh()
    setBusy(false)
  }

  return (
    <span className="flex items-center gap-2">
      <button
        type="button"
        onClick={toggle}
        disabled={busy}
        className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-xs ${
          reviewed ? 'border-stone-200 text-stone-500' : 'border-emerald-700 text-emerald-800 hover:bg-emerald-50'
        } disabled:opacity-50`}
      >
        {reviewed ? <><Undo2 size={12} /> Unreview</> : <><Check size={12} /> Mark reviewed</>}
      </button>
      {error && <span className="text-red-600">{error}</span>}
    </span>
  )
}

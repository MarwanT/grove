'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Trash2 } from 'lucide-react'
import { api } from '@/lib/api/client'

/**
 * Delete a whole receipt (its line items cascade). Confirms first because
 * removing the buy shifts historical ingredient_prices averages and drops the
 * stock those lines contributed.
 */
export default function DeleteReceiptButton({ id }: { id: string }) {
  const router = useRouter()
  const [busy, setBusy]   = useState(false)
  const [error, setError] = useState('')

  async function remove() {
    if (busy) return
    const ok = window.confirm(
      'Delete this whole receipt and all its items? Ingredient stock and past averages will shift.',
    )
    if (!ok) return
    setBusy(true); setError('')
    const result = await api.receipts.delete(id)
    if (!result.ok) { setError(result.error); setBusy(false); return }
    router.push('/receipts')
    router.refresh()
  }

  return (
    <div>
      <button
        type="button"
        onClick={remove}
        disabled={busy}
        className="flex items-center gap-2 text-red-700 text-sm font-medium px-3 py-2 rounded-lg active:bg-red-50 disabled:opacity-50"
      >
        <Trash2 size={16} />
        {busy ? 'Deleting…' : 'Delete receipt'}
      </button>
      {error && <p className="text-sm text-red-600 bg-red-50 rounded-lg px-3 py-2 mt-2">{error}</p>}
    </div>
  )
}

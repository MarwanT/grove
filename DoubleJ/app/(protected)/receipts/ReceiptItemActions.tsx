'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Minus, MoreVertical, Trash2 } from 'lucide-react'
import { api } from '@/lib/api/client'

type Props = {
  receiptId: string
  itemId:    string
  remaining: number
  // Supply lines have no stock, so they show only Delete (no −1 / deplete).
  showStockControls?: boolean
}

/**
 * Inline mutation controls for a single receipt line item: decrement
 * remaining by 1, mark depleted (remaining → 0), and delete the line.
 *
 * Line items are otherwise immutable; correcting a typo means deleting the
 * whole receipt and re-entering it. Delete/deplete shift historical
 * ingredient_prices averages, so delete prompts a native confirm.
 */
export default function ReceiptItemActions({ receiptId, itemId, remaining, showStockControls = true }: Props) {
  const router = useRouter()
  const [menuOpen, setMenuOpen] = useState(false)
  const [busy, setBusy]         = useState(false)
  const [error, setError]       = useState('')
  const [, startTransition]     = useTransition()

  async function setRemaining(next: number) {
    if (busy) return
    setBusy(true); setError('')
    const result = await api.receipts.items.updateRemaining(receiptId, itemId, next)
    setBusy(false)
    if (!result.ok) { setError(result.error); return }
    startTransition(() => router.refresh())
  }

  async function remove() {
    if (busy) return
    setMenuOpen(false)
    const ok = window.confirm('Delete this item? Past averages for this ingredient may shift.')
    if (!ok) return
    setBusy(true); setError('')
    const result = await api.receipts.items.delete(receiptId, itemId)
    setBusy(false)
    if (!result.ok) { setError(result.error); return }
    startTransition(() => router.refresh())
  }

  // Supply lines: delete only.
  if (!showStockControls) {
    return (
      <div className="inline-flex items-center relative">
        <button
          type="button"
          onClick={remove}
          disabled={busy}
          className="w-7 h-7 rounded-full text-red-600 active:bg-red-50 disabled:opacity-30 flex items-center justify-center"
          aria-label="Delete item"
        >
          <Trash2 size={14} />
        </button>
        {error && (
          <span className="absolute -bottom-5 right-0 text-xs text-red-600 whitespace-nowrap">
            {error}
          </span>
        )}
      </div>
    )
  }

  return (
    <div className="inline-flex items-center gap-1 relative">
      <button
        type="button"
        onClick={() => setRemaining(remaining - 1)}
        disabled={busy || remaining === 0}
        className="w-7 h-7 rounded-full bg-stone-100 text-stone-700 active:bg-stone-200 disabled:opacity-30 flex items-center justify-center"
        aria-label="Decrease remaining by 1"
      >
        <Minus size={14} />
      </button>
      <button
        type="button"
        onClick={() => setMenuOpen(o => !o)}
        disabled={busy}
        className="w-7 h-7 rounded-full text-stone-500 active:bg-stone-100 disabled:opacity-30 flex items-center justify-center"
        aria-label="More actions"
      >
        <MoreVertical size={14} />
      </button>
      {menuOpen && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setMenuOpen(false)} />
          <div className="absolute right-0 top-9 z-20 bg-white border border-stone-200 rounded-lg shadow-md py-1 min-w-[9rem]">
            <button
              type="button"
              onClick={() => { setMenuOpen(false); setRemaining(0) }}
              disabled={remaining === 0}
              className="block w-full text-left px-3 py-1.5 text-sm hover:bg-stone-50 disabled:opacity-40"
            >
              Mark depleted
            </button>
            <button
              type="button"
              onClick={remove}
              className="block w-full text-left px-3 py-1.5 text-sm text-red-600 hover:bg-red-50"
            >
              Delete
            </button>
          </div>
        </>
      )}
      {error && (
        <span className="absolute -bottom-5 right-0 text-xs text-red-600 whitespace-nowrap">
          {error}
        </span>
      )}
    </div>
  )
}

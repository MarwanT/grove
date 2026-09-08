'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Archive, Trash2, Undo2 } from 'lucide-react'
import { api } from '@/lib/api/client'

type Mode = 'delete' | 'archive' | 'unarchive'

/**
 * Destructive action on the customer detail page. The mode is picked
 * by the server-rendered page from the customer's usage:
 *
 *   - `delete`   — no orders + no subscriptions; hard delete safe.
 *   - `archive`  — has usage; soft-delete keeps history intact.
 *   - `unarchive` — already archived (non-merged); restore to active.
 *
 * The server still re-validates: the DELETE route 409s if anyone
 * sneaks an order in mid-edit.
 */
export default function RemoveButton({ id, mode }: { id: string; mode: Mode }) {
  const router = useRouter()
  const [loading, setLoading] = useState(false)

  async function run() {
    if (loading) return
    if (mode === 'delete') {
      if (!window.confirm('Delete this customer permanently? This can\'t be undone.')) return
    } else if (mode === 'archive') {
      if (!window.confirm('Archive this customer? Their orders and subscriptions stay; the customer just disappears from active pickers.')) return
    }
    setLoading(true)
    const result = mode === 'delete'
      ? await api.customers.delete(id)
      : await api.customers.update(id, { archived_at: mode === 'archive' ? new Date().toISOString() : null })
    setLoading(false)
    if (!result.ok) {
      alert(
        mode === 'delete'
          ? `Couldn't delete: ${result.error}`
          : `Couldn't ${mode}: ${result.error}`,
      )
      return
    }
    if (mode === 'unarchive') {
      router.refresh()
    } else {
      router.push('/settings/customers')
    }
  }

  if (mode === 'delete') {
    return (
      <button
        type="button"
        onClick={run}
        disabled={loading}
        className="inline-flex items-center gap-1 text-xs font-medium text-red-600 active:text-red-700 disabled:opacity-50"
      >
        <Trash2 size={14} /> {loading ? 'Deleting…' : 'Delete'}
      </button>
    )
  }
  if (mode === 'archive') {
    return (
      <button
        type="button"
        onClick={run}
        disabled={loading}
        className="inline-flex items-center gap-1 text-xs font-medium text-stone-600 active:text-stone-800 disabled:opacity-50"
      >
        <Archive size={14} /> {loading ? 'Archiving…' : 'Archive'}
      </button>
    )
  }
  return (
    <button
      type="button"
      onClick={run}
      disabled={loading}
      className="inline-flex items-center gap-1 text-xs font-medium text-amber-800 active:text-amber-900 disabled:opacity-50"
    >
      <Undo2 size={14} /> {loading ? 'Restoring…' : 'Unarchive'}
    </button>
  )
}

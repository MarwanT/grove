'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Plus, Archive, ArchiveRestore } from 'lucide-react'
import { api } from '@/lib/api/client'

export type StoreRow = {
  id: string; code: number; name: string; archived_at: string | null
}

export default function StoreList({ stores: initial }: { stores: StoreRow[] }) {
  const router = useRouter()
  const [items, setItems]               = useState(initial)
  const [newName, setNewName]           = useState('')
  const [creating, setCreating]         = useState(false)
  const [showArchived, setShowArchived] = useState(false)
  const [error, setError]               = useState('')

  function refresh() { router.refresh() }

  async function addStore() {
    const trimmed = newName.trim()
    if (!trimmed) return
    setCreating(true); setError('')
    const result = await api.stores.create({ name: trimmed })
    setCreating(false)
    if (!result.ok) { setError(result.error); return }
    setItems(arr => [...arr, result.data.store].sort((a, b) => a.code - b.code))
    setNewName('')
    refresh()
  }

  async function saveName(id: string, raw: string): Promise<boolean> {
    const trimmed = raw.trim()
    const current = items.find(s => s.id === id)
    if (!current)                 return false
    if (trimmed === '')           return false  // EditableText resets to canonical
    if (trimmed === current.name) return true   // no-op, accept silently
    const previous = current.name
    setItems(arr => arr.map(s => s.id === id ? { ...s, name: trimmed } : s))
    const result = await api.stores.update(id, { name: trimmed })
    if (!result.ok) {
      setError(`${previous}: ${result.error}`)
      setItems(arr => arr.map(s => s.id === id ? { ...s, name: previous } : s))
      return false
    }
    refresh()
    return true
  }

  async function toggleArchive(id: string, archive: boolean) {
    setError('')
    const previous = items.find(s => s.id === id)?.archived_at ?? null
    const next = archive ? new Date().toISOString() : null
    setItems(arr => arr.map(s => s.id === id ? { ...s, archived_at: next } : s))
    const result = await api.stores.update(id, { archived_at: next })
    if (!result.ok) {
      setError(result.error)
      setItems(arr => arr.map(s => s.id === id ? { ...s, archived_at: previous } : s))
      return
    }
    refresh()
  }

  const visible       = showArchived ? items : items.filter(s => !s.archived_at)
  const archivedCount = items.filter(s => s.archived_at).length

  return (
    <div className="space-y-4">
      {/* Add store */}
      <div className="bg-white rounded-2xl border border-stone-100 shadow-sm p-3">
        <label className="block text-stone-500 text-xs mb-1">New store</label>
        <div className="flex items-center gap-2">
          <input
            type="text"
            value={newName}
            onChange={e => setNewName(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') addStore() }}
            placeholder="e.g. Spinneys"
            className={inputClass}
            disabled={creating}
          />
          <button
            type="button"
            onClick={addStore}
            disabled={creating || !newName.trim()}
            className="shrink-0 inline-flex items-center gap-1 rounded-lg bg-amber-800 text-white text-sm font-medium px-3 py-1.5 disabled:opacity-50 active:bg-amber-900"
          >
            <Plus size={14} /> Add
          </button>
        </div>
      </div>

      {error && <p className="text-sm text-red-600 bg-red-50 rounded-lg px-3 py-2">{error}</p>}

      {archivedCount > 0 && (
        <button
          type="button"
          onClick={() => setShowArchived(v => !v)}
          className="text-sm text-stone-500 underline underline-offset-2"
        >
          {showArchived ? 'Hide' : 'Show'} archived ({archivedCount})
        </button>
      )}

      {/* List */}
      <ul className="space-y-2">
        {visible.map(s => {
          const archived = s.archived_at != null
          return (
            <li
              key={s.id}
              className={`bg-white rounded-2xl border border-stone-100 shadow-sm p-3 flex items-center gap-2 ${archived ? 'opacity-60' : ''}`}
            >
              <span className="text-xs text-stone-400 tabular-nums shrink-0">#{s.code}</span>
              <EditableText
                value={s.name}
                commit={raw => saveName(s.id, raw)}
                className="flex-1 min-w-0 font-medium text-stone-800 bg-transparent focus:outline-none focus:ring-2 focus:ring-amber-700 rounded px-1 py-0.5"
              />
              {archived && (
                <span className="text-xs px-2 py-0.5 rounded-full bg-stone-100 text-stone-500 font-medium shrink-0">
                  Archived
                </span>
              )}
              <button
                type="button"
                onClick={() => toggleArchive(s.id, !archived)}
                className="shrink-0 w-8 h-8 rounded-full text-stone-500 active:bg-stone-100 flex items-center justify-center"
                aria-label={archived ? 'Restore store' : 'Archive store'}
                title={archived ? 'Restore' : 'Archive'}
              >
                {archived ? <ArchiveRestore size={16} /> : <Archive size={16} />}
              </button>
            </li>
          )
        })}
        {visible.length === 0 && (
          <p className="text-center text-stone-400 py-6">No stores yet.</p>
        )}
      </ul>
    </div>
  )
}

const inputClass =
  'block w-full rounded-lg border border-stone-200 px-2 py-1.5 text-sm bg-white text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-700'

/**
 * Controlled inline-edit input. Holds a draft, syncs to the canonical value
 * when it changes (rollback / external update) by adjusting state during
 * render — React's recommended alternative to a resync effect — and commits
 * on blur. If commit returns false (rejected or unchanged), the input snaps
 * back so the DOM never drifts from state.
 */
function EditableText({
  value, commit, ...rest
}: {
  value:   string
  commit:  (raw: string) => Promise<boolean> | boolean
} & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onBlur' | 'onChange'>) {
  const [draft, setDraft]         = useState(value)
  const [lastValue, setLastValue] = useState(value)
  if (value !== lastValue) {
    setLastValue(value)
    setDraft(value)
  }

  return (
    <input
      {...rest}
      value={draft}
      onChange={e => setDraft(e.target.value)}
      onBlur={async e => {
        const ok = await commit(e.target.value)
        if (!ok) setDraft(value)
      }}
    />
  )
}

'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Plus } from 'lucide-react'
import { api } from '@/lib/api/client'
import { formatGrams } from '@/lib/utils'
import type { IngredientRow } from '@/lib/queries/overview'

type Props = {
  ingredients: IngredientRow[]
  stock:       Map<string, number>   // ingredient_id → on-hand grams
}

export default function IngredientsList({ ingredients: initial, stock }: Props) {
  const router = useRouter()
  const [items, setItems] = useState(initial)
  const [newName, setNewName] = useState('')
  const [creating, setCreating] = useState(false)
  const [error, setError]       = useState('')

  function refresh() { router.refresh() }

  async function addIngredient() {
    const trimmed = newName.trim()
    if (!trimmed) return
    setCreating(true); setError('')
    const result = await api.ingredients.create({ name: trimmed })
    setCreating(false)
    if (!result.ok) { setError(result.error); return }
    setItems(arr => [...arr, result.data.ingredient].sort((a, b) => a.name.localeCompare(b.name)))
    setNewName('')
    refresh()
  }

  async function saveName(id: string, raw: string): Promise<boolean> {
    const trimmed = raw.trim()
    const current = items.find(i => i.id === id)
    if (!current)                    return false
    if (trimmed === '')              return false  // EditableText resets to canonical
    if (trimmed === current.name)    return true   // no-op, accept silently
    const previous = current.name
    setItems(arr => arr.map(i => i.id === id ? { ...i, name: trimmed } : i))
    const result = await api.ingredients.update(id, { name: trimmed })
    if (!result.ok) {
      setError(`${previous}: ${result.error}`)
      setItems(arr => arr.map(i => i.id === id ? { ...i, name: previous } : i))
      return false
    }
    refresh()
    return true
  }

  async function saveThreshold(id: string, raw: string): Promise<boolean> {
    const next = raw === '' ? null : Number(raw)
    if (raw !== '' && (Number.isNaN(next) || (next as number) < 0)) return false
    const previous = items.find(i => i.id === id)?.low_stock_threshold_g ?? null
    if (next === previous) return true
    setItems(arr => arr.map(i => i.id === id ? { ...i, low_stock_threshold_g: next } : i))
    const result = await api.ingredients.update(id, { low_stock_threshold_g: next })
    if (!result.ok) {
      setError(result.error)
      setItems(arr => arr.map(i => i.id === id ? { ...i, low_stock_threshold_g: previous } : i))
      return false
    }
    refresh()
    return true
  }

  return (
    <div className="space-y-4">
      {/* Add ingredient */}
      <div className="bg-white rounded-2xl border border-stone-100 shadow-sm p-3">
        <label className="block text-stone-500 text-xs mb-1">New ingredient</label>
        <div className="flex items-center gap-2">
          <input
            type="text"
            value={newName}
            onChange={e => setNewName(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') addIngredient() }}
            placeholder="e.g. Pumpkin seeds"
            className={inputClass}
            disabled={creating}
          />
          <button
            type="button"
            onClick={addIngredient}
            disabled={creating || !newName.trim()}
            className="shrink-0 inline-flex items-center gap-1 rounded-lg bg-amber-800 text-white text-sm font-medium px-3 py-1.5 disabled:opacity-50 active:bg-amber-900"
          >
            <Plus size={14} /> Add
          </button>
        </div>
      </div>

      {error && <p className="text-sm text-red-600 bg-red-50 rounded-lg px-3 py-2">{error}</p>}

      {/* List */}
      <ul className="space-y-2">
        {items.map(i => {
          const onHand = stock.get(i.id) ?? 0
          const low    = i.low_stock_threshold_g != null && onHand < i.low_stock_threshold_g
          return (
            <li
              key={i.id}
              className="bg-white rounded-2xl border border-stone-100 shadow-sm p-3 space-y-2"
            >
              <EditableText
                value={i.name}
                commit={raw => saveName(i.id, raw)}
                className="w-full font-medium text-stone-800 bg-transparent focus:outline-none focus:ring-2 focus:ring-amber-700 rounded px-1 py-0.5"
              />
              <div className="flex items-end gap-3">
                <label className="block flex-1">
                  <span className="text-stone-500 text-xs">Low-stock threshold (g)</span>
                  <EditableText
                    type="number"
                    inputMode="decimal"
                    min={0}
                    step="100"
                    value={i.low_stock_threshold_g != null ? String(i.low_stock_threshold_g) : ''}
                    placeholder="off"
                    commit={raw => saveThreshold(i.id, raw)}
                    className={inputClass}
                  />
                </label>
                <div className="text-right text-xs pb-1.5">
                  <p className="text-stone-400">On hand</p>
                  <p className={`font-semibold tabular-nums ${low ? 'text-red-700' : 'text-stone-700'}`}>
                    {formatGrams(onHand)}
                  </p>
                  {low && (
                    <p className="text-red-700 font-medium">Low</p>
                  )}
                </div>
              </div>
            </li>
          )
        })}
        {items.length === 0 && (
          <p className="text-center text-stone-400 py-6">No ingredients yet.</p>
        )}
      </ul>
    </div>
  )
}

const inputClass =
  'block w-full rounded-lg border border-stone-200 px-2 py-1.5 text-sm bg-white text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-700'

/**
 * Controlled inline-edit input. Holds a draft, syncs to the canonical
 * value when it changes (rollback / external update), and commits on
 * blur. If the commit returns false (rejected or unchanged), the input
 * snaps back to the canonical value so the DOM never drifts from state.
 */
function EditableText({
  value, commit, ...rest
}: {
  value:   string
  commit:  (raw: string) => Promise<boolean> | boolean
} & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onBlur' | 'onChange'>) {
  const [draft, setDraft] = useState(value)
  // Sync the draft when the canonical value changes (rollback / external
  // update) by adjusting state during render — React's recommended pattern
  // over a setState-in-effect (which cascades an extra render).
  const [syncedValue, setSyncedValue] = useState(value)
  if (value !== syncedValue) {
    setSyncedValue(value)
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

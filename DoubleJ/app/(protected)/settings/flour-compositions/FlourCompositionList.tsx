'use client'

import { useMemo, useState } from 'react'
import { Lock, MoreVertical, Plus, Trash2 } from 'lucide-react'
import { api } from '@/lib/api/client'
import IngredientPicker, { type IngredientRef } from '@/components/IngredientPicker'
import { useCreateIngredient } from '@/lib/hooks/useCreateIngredient'

export type IngredientRow = { id: string; name: string }
export type PartRow       = { ingredient_id: string; grams: number }
export type FlourCompositionRow = {
  id:          string
  code:        number
  name:        string
  archived_at: string | null
  parts:       PartRow[]
  inUseCount:  number
}

/**
 * Settings → Flour compositions list. Same shape as Settings → Recipes
 * minus the price inputs. One card per composition with code prefix,
 * editable name, parts editor (locked when used), ⋯ menu for archive,
 * and a "Show archived" toggle on the header.
 */
export default function FlourCompositionList({
  compositions: initial, ingredients,
}: {
  compositions: FlourCompositionRow[]
  ingredients:  IngredientRow[]
}) {
  const [comps, setComps]               = useState(initial)
  const [showArchived, setShowArchived] = useState(false)
  const [adding, setAdding]             = useState(false)

  const active   = useMemo(() => comps.filter(c => c.archived_at == null), [comps])
  const archived = useMemo(() => comps.filter(c => c.archived_at != null), [comps])

  function patchLocal(id: string, patch: Partial<FlourCompositionRow>) {
    setComps(cs => cs.map(c => c.id === id ? { ...c, ...patch } : c))
  }
  function removeLocal(id: string) {
    setComps(cs => cs.filter(c => c.id !== id))
  }

  // Save callback for the draft card. Throws on failure so the draft
  // can render the error inline without losing what the user typed.
  async function createComp(draft: { name: string; parts: PartRow[] }) {
    const result = await api.flourCompositions.create(draft)
    if (!result.ok) throw new Error(result.error)
    setComps(cs => [...cs, {
      ...result.data.flourComposition,
      parts:      draft.parts,
      inUseCount: 0,
    }])
    setAdding(false)
  }

  return (
    <>
      <div className="flex items-center justify-between gap-2 mb-3">
        <label className="text-sm text-stone-500 inline-flex items-center gap-2">
          <input
            type="checkbox"
            checked={showArchived}
            onChange={e => setShowArchived(e.target.checked)}
            className="accent-amber-700"
          />
          Show archived ({archived.length})
        </label>
        <button
          type="button"
          onClick={() => setAdding(true)}
          className="text-sm text-amber-800 font-medium inline-flex items-center gap-1 active:text-amber-900"
        >
          <Plus size={16} /> New composition
        </button>
      </div>

      {adding && (
        <ul className="space-y-3 mb-3">
          <DraftCard
            ingredients={ingredients}
            onSave={createComp}
            onCancel={() => setAdding(false)}
          />
        </ul>
      )}

      {active.length === 0 && archived.length === 0 ? (
        <p className="text-center text-stone-400 py-8">No compositions yet.</p>
      ) : (
        <ul className="space-y-3">
          {active.map(c => (
            <Card key={c.id} comp={c} ingredients={ingredients}
              onLocalPatch={p => patchLocal(c.id, p)} onLocalRemove={() => removeLocal(c.id)} />
          ))}
          {showArchived && archived.map(c => (
            <Card key={c.id} comp={c} ingredients={ingredients}
              onLocalPatch={p => patchLocal(c.id, p)} onLocalRemove={() => removeLocal(c.id)} archived />
          ))}
        </ul>
      )}
    </>
  )
}

function Card({
  comp, ingredients, onLocalPatch, onLocalRemove, archived,
}: {
  comp:          FlourCompositionRow
  ingredients:   IngredientRow[]
  onLocalPatch:  (patch: Partial<FlourCompositionRow>) => void
  onLocalRemove: () => void
  archived?:     boolean
}) {
  const [parts, setParts]   = useState<PartRow[]>(comp.parts)
  const [saving, setSaving] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [error, setError]   = useState<string | null>(null)

  const ingredientById = useMemo(
    () => new Map(ingredients.map(i => [i.id, i.name])),
    [ingredients],
  )
  const availableForPicker: IngredientRef[] = useMemo(
    () => ingredients.filter(i => !parts.some(p => p.ingredient_id === i.id)),
    [ingredients, parts],
  )
  const createIngredient = useCreateIngredient(setError)

  async function saveName(name: string) {
    setSaving(true)
    const result = await api.flourCompositions.update(comp.id, { name })
    setSaving(false)
    if (!result.ok) { alert(`Couldn't save: ${result.error}`); return }
    onLocalPatch({ name })
  }

  async function saveParts(next: PartRow[]) {
    setSaving(true); setError(null)
    const result = await api.flourCompositions.update(comp.id, { parts: next })
    setSaving(false)
    if (!result.ok) {
      setError(result.error)
      setParts(comp.parts)
      return
    }
    onLocalPatch({ parts: next })
  }

  function addPart(ingredientId: string) {
    if (parts.some(p => p.ingredient_id === ingredientId)) return
    setParts([...parts, { ingredient_id: ingredientId, grams: 0 }])
  }

  function updateGrams(ingredientId: string, raw: string) {
    const grams = raw === '' ? 0 : Number(raw)
    if (Number.isNaN(grams) || grams < 0) return
    const next = parts.map(p => p.ingredient_id === ingredientId ? { ...p, grams } : p)
    setParts(next)
    saveParts(next)
  }

  function removePart(ingredientId: string) {
    const next = parts.filter(p => p.ingredient_id !== ingredientId)
    setParts(next)
    saveParts(next)
  }

  async function toggleArchive() {
    setMenuOpen(false)
    setSaving(true)
    const archived_at = comp.archived_at == null ? new Date().toISOString() : null
    const result = await api.flourCompositions.update(comp.id, { archived_at })
    setSaving(false)
    if (!result.ok) { alert(`Couldn't ${archived_at ? 'archive' : 'unarchive'}: ${result.error}`); return }
    // Push the change up so the parent re-renders the row into the
    // archived bucket. router.refresh() alone wouldn't do it because
    // useState ignores new `initial` props after the initial mount.
    onLocalPatch({ archived_at })
  }

  async function deleteComp() {
    setMenuOpen(false)
    if (saving) return
    if (!window.confirm(`Delete composition #${comp.code} ${comp.name}? This can't be undone.`)) return
    setSaving(true)
    const result = await api.flourCompositions.delete(comp.id)
    setSaving(false)
    if (!result.ok) { alert(`Couldn't delete: ${result.error}`); return }
    onLocalRemove()
  }

  return (
    <li className={`bg-white rounded-2xl border shadow-sm ${
      archived ? 'border-stone-100 opacity-60' : 'border-stone-100'
    }`}>
      <div className="px-4 py-3">
        <div className="flex items-center gap-3">
          <span className="text-stone-400 text-xs font-mono shrink-0">#{comp.code}</span>
          <input
            type="text"
            defaultValue={comp.name}
            onBlur={e => {
              const v = e.target.value.trim()
              if (v && v !== comp.name) saveName(v)
            }}
            className="flex-1 min-w-0 rounded-lg border border-transparent hover:border-stone-200 focus:border-amber-700 px-2 py-1 text-base font-medium text-stone-800 bg-transparent focus:outline-none"
          />
          <div className="relative shrink-0">
            <button
              type="button"
              onClick={() => setMenuOpen(o => !o)}
              disabled={saving}
              aria-label="More actions"
              className="w-8 h-8 rounded-lg text-stone-500 active:bg-stone-50 flex items-center justify-center disabled:opacity-40"
            >
              <MoreVertical size={18} />
            </button>
            {menuOpen && (
              <>
                <div className="fixed inset-0 z-10" onClick={() => setMenuOpen(false)} />
                <div className="absolute right-0 top-9 z-20 bg-white border border-stone-200 rounded-lg shadow-md py-1 min-w-[10rem]">
                  <button
                    type="button"
                    onClick={toggleArchive}
                    className="block w-full text-left px-3 py-1.5 text-sm text-stone-700 hover:bg-stone-50"
                  >
                    {archived ? 'Unarchive' : 'Archive'}
                  </button>
                  {comp.inUseCount === 0 && (
                    <button
                      type="button"
                      onClick={deleteComp}
                      className="block w-full text-left px-3 py-1.5 text-sm text-red-600 hover:bg-red-50"
                    >
                      Delete
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        </div>

        {comp.inUseCount > 0 && (
          <p className="mt-3 inline-flex items-center gap-1.5 text-xs text-stone-500">
            <Lock size={12} className="text-stone-400" aria-hidden />
            Used in <strong className="text-stone-700">{comp.inUseCount}</strong>
            {' '}product{comp.inUseCount === 1 ? '' : 's'}.
            <span className="text-stone-400">Edits here only affect future production.</span>
          </p>
        )}

        <div className="mt-3">
          <p className="text-xs uppercase tracking-wider text-stone-400 mb-1.5">Parts</p>
          <ul className="space-y-1.5">
            {parts.map(p => (
              <li key={p.ingredient_id} className="flex items-center gap-2 text-sm">
                <span className="flex-1 text-stone-700 truncate">{ingredientById.get(p.ingredient_id) ?? '—'}</span>
                <div className="flex items-center gap-1">
                  {/* `key` includes p.grams so the uncontrolled input
                      remounts after every saved change AND after a
                      rollback — guarantees the displayed value matches
                      state even when saveParts rejects and reverts. */}
                  <input
                    key={`${p.ingredient_id}-${p.grams}`}
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="1"
                    defaultValue={p.grams}
                    disabled={saving}
                    onBlur={e => {
                      if (Number(e.target.value || 0) !== p.grams) updateGrams(p.ingredient_id, e.target.value)
                    }}
                    className="w-20 text-right rounded-lg border border-stone-200 px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-amber-700 disabled:opacity-50"
                  />
                  <span className="text-stone-400 text-xs w-4">g</span>
                  <button
                    type="button"
                    onClick={() => removePart(p.ingredient_id)}
                    disabled={saving}
                    aria-label="Remove ingredient"
                    className="p-1 text-stone-400 hover:text-red-600 active:text-red-700 disabled:opacity-30"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </li>
            ))}
          </ul>

          <div className="mt-2">
            <IngredientPicker
              value={null}
              valueLabel=""
              label="Add ingredient"
              ingredients={availableForPicker}
              createIngredient={createIngredient}
              onSelect={id => addPart(id)}
              clearOnSelect
            />
          </div>

          {error && <p className="text-xs text-red-600 mt-2">{error}</p>}
        </div>
      </div>
    </li>
  )
}

/**
 * Unsaved composition card. Mirrors the saved Card layout (name +
 * parts) but holds every field in local state until Save. Errors
 * render inline so the user can fix and retry without losing what
 * they typed.
 */
function DraftCard({
  ingredients, onSave, onCancel,
}: {
  ingredients: IngredientRow[]
  onSave: (draft: { name: string; parts: PartRow[] }) => Promise<void>
  onCancel: () => void
}) {
  const [name, setName]     = useState('')
  const [parts, setParts]   = useState<PartRow[]>([])
  const [saving, setSaving] = useState(false)
  const [error, setError]   = useState<string | null>(null)

  const ingredientById = useMemo(
    () => new Map(ingredients.map(i => [i.id, i.name])),
    [ingredients],
  )
  const availableForPicker: IngredientRef[] = useMemo(
    () => ingredients.filter(i => !parts.some(p => p.ingredient_id === i.id)),
    [ingredients, parts],
  )
  const createIngredient = useCreateIngredient(setError)

  function addPart(id: string) {
    if (parts.some(p => p.ingredient_id === id)) return
    setParts(ps => [...ps, { ingredient_id: id, grams: 0 }])
  }
  function setGrams(id: string, raw: string) {
    const g = raw === '' ? 0 : Number(raw)
    if (Number.isNaN(g) || g < 0) return
    setParts(ps => ps.map(p => p.ingredient_id === id ? { ...p, grams: g } : p))
  }
  function removePart(id: string) {
    setParts(ps => ps.filter(p => p.ingredient_id !== id))
  }

  async function save() {
    if (!name.trim() || saving) return
    setSaving(true); setError(null)
    try {
      await onSave({ name: name.trim(), parts })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Save failed')
      setSaving(false)
    }
  }

  return (
    <li className="bg-amber-50 border border-amber-200 rounded-2xl shadow-sm">
      <div className="px-4 py-3 space-y-3">
        <div className="flex items-center gap-3">
          <span className="text-stone-400 text-xs font-mono shrink-0">new</span>
          <input
            type="text"
            value={name}
            onChange={e => setName(e.target.value)}
            placeholder="Composition name"
            autoFocus
            className="flex-1 min-w-0 rounded-lg border border-stone-200 px-2 py-1 text-base font-medium text-stone-800 bg-white focus:outline-none focus:ring-2 focus:ring-amber-700"
          />
        </div>

        <div>
          <p className="text-xs uppercase tracking-wider text-stone-400 mb-1.5">Parts</p>
          <ul className="space-y-1.5">
            {parts.map(p => (
              <li key={p.ingredient_id} className="flex items-center gap-2 text-sm">
                <span className="flex-1 text-stone-700 truncate">{ingredientById.get(p.ingredient_id) ?? '—'}</span>
                <div className="flex items-center gap-1">
                  <input
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="1"
                    value={p.grams}
                    onChange={e => setGrams(p.ingredient_id, e.target.value)}
                    className="w-20 text-right rounded-lg border border-stone-200 px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-amber-700"
                  />
                  <span className="text-stone-400 text-xs w-4">g</span>
                  <button
                    type="button"
                    onClick={() => removePart(p.ingredient_id)}
                    aria-label="Remove ingredient"
                    className="p-1 text-stone-400 hover:text-red-600 active:text-red-700"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </li>
            ))}
          </ul>
          <div className="mt-2">
            <IngredientPicker
              value={null}
              valueLabel=""
              label="Add ingredient"
              ingredients={availableForPicker}
              createIngredient={createIngredient}
              onSelect={id => addPart(id)}
              clearOnSelect
            />
          </div>
          {error && <p className="text-xs text-red-600 mt-2">{error}</p>}
        </div>

        <div className="flex gap-2 pt-1">
          <button
            type="button"
            onClick={save}
            disabled={saving || !name.trim()}
            className="flex-1 py-2 rounded-lg bg-amber-800 text-white text-sm font-semibold active:bg-amber-900 disabled:opacity-50"
          >
            {saving ? 'Saving…' : 'Save composition'}
          </button>
          <button
            type="button"
            onClick={onCancel}
            disabled={saving}
            className="px-4 py-2 rounded-lg border border-stone-200 text-stone-700 text-sm"
          >
            Cancel
          </button>
        </div>
      </div>
    </li>
  )
}

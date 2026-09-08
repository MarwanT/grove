'use client'

import { useMemo, useState } from 'react'
import { Lock, MoreVertical, Plus, Trash2 } from 'lucide-react'
import { api } from '@/lib/api/client'
import { priceChanged } from '@/lib/pricing'
import IngredientPicker, { type IngredientRef } from '@/components/IngredientPicker'
import { useCreateIngredient } from '@/lib/hooks/useCreateIngredient'

export type IngredientRow = { id: string; name: string }
export type PartRow       = { ingredient_id: string; grams: number }
export type RecipeRow     = {
  id:              string
  code:            number
  name:            string
  default_price:   number | null
  wholesale_price: number | null
  archived_at:     string | null
  parts:           PartRow[]
  inUseCount:      number
}

/**
 * Settings → Recipes list. One card per recipe with:
 *   - #code (stable) + editable name + retail/wholesale prices
 *   - Parts editor (ingredient + grams rows) — read-only with a banner
 *     when the recipe is used in any bread.
 *   - ⋯ menu with Archive / Unarchive.
 * Archived recipes are hidden by default; toggle "Show archived" to
 * reveal them greyed out below the active set.
 */
export default function RecipeList({
  recipes: initial, ingredients,
}: {
  recipes:     RecipeRow[]
  ingredients: IngredientRow[]
}) {
  const [recipes, setRecipes]         = useState(initial)
  const [showArchived, setShowArchived] = useState(false)
  const [adding, setAdding]           = useState(false)

  const active   = useMemo(() => recipes.filter(r => r.archived_at == null), [recipes])
  const archived = useMemo(() => recipes.filter(r => r.archived_at != null), [recipes])

  function patchLocal(id: string, patch: Partial<RecipeRow>) {
    setRecipes(rs => rs.map(r => r.id === id ? { ...r, ...patch } : r))
  }
  function removeLocal(id: string) {
    setRecipes(rs => rs.filter(r => r.id !== id))
  }

  // Called by the draft card on Save with the fully-filled payload.
  // Throws on failure so the draft can surface the error inline.
  async function createRecipe(draft: {
    name: string; default_price: number | null; wholesale_price: number | null; parts: PartRow[]
  }) {
    const result = await api.recipes.create(draft)
    if (!result.ok) throw new Error(result.error)
    setRecipes(rs => [...rs, {
      ...result.data.recipe,
      parts:      draft.parts,
      inUseCount: 0,
    }])
    setAdding(false)
  }

  return (
    <>
      {/* Header controls */}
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
          <Plus size={16} /> New recipe
        </button>
      </div>

      {adding && (
        <ul className="space-y-3 mb-3">
          <RecipeDraftCard
            ingredients={ingredients}
            onSave={createRecipe}
            onCancel={() => setAdding(false)}
          />
        </ul>
      )}

      {active.length === 0 && archived.length === 0 ? (
        <p className="text-center text-stone-400 py-8">No recipes yet.</p>
      ) : (
        <ul className="space-y-3">
          {active.map(r => (
            <RecipeCard
              key={r.id} recipe={r} ingredients={ingredients}
              onLocalPatch={p => patchLocal(r.id, p)}
              onLocalRemove={() => removeLocal(r.id)}
            />
          ))}
          {showArchived && archived.map(r => (
            <RecipeCard
              key={r.id} recipe={r} ingredients={ingredients}
              onLocalPatch={p => patchLocal(r.id, p)}
              onLocalRemove={() => removeLocal(r.id)}
              archived
            />
          ))}
        </ul>
      )}
    </>
  )
}

function RecipeCard({
  recipe, ingredients, onLocalPatch, onLocalRemove, archived,
}: {
  recipe:        RecipeRow
  ingredients:   IngredientRow[]
  onLocalPatch:  (patch: Partial<RecipeRow>) => void
  onLocalRemove: () => void
  archived?:     boolean
}) {
  const [parts, setParts]   = useState<PartRow[]>(recipe.parts)
  const [saving, setSaving] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [error, setError]   = useState<string | null>(null)

  const ingredientById = useMemo(
    () => new Map(ingredients.map(i => [i.id, i.name])),
    [ingredients],
  )
  // Drop ingredients that are already in this recipe from the picker.
  const availableForPicker: IngredientRef[] = useMemo(
    () => ingredients.filter(i => !parts.some(p => p.ingredient_id === i.id)),
    [ingredients, parts],
  )
  const createIngredient = useCreateIngredient(setError)

  async function saveScalar(patch: { name?: string; default_price?: number | null; wholesale_price?: number | null }) {
    setSaving(true)
    const result = await api.recipes.update(recipe.id, patch)
    setSaving(false)
    if (!result.ok) { alert(`Couldn't save: ${result.error}`); return }
    onLocalPatch(patch)
  }

  async function saveParts(next: PartRow[]) {
    setSaving(true); setError(null)
    const result = await api.recipes.update(recipe.id, { parts: next })
    setSaving(false)
    if (!result.ok) {
      setError(result.error)
      // Roll back the local state.
      setParts(recipe.parts)
      return
    }
    onLocalPatch({ parts: next })
  }

  function addPart(ingredientId: string) {
    if (parts.some(p => p.ingredient_id === ingredientId)) return
    const next = [...parts, { ingredient_id: ingredientId, grams: 0 }]
    setParts(next)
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
    const archived_at = recipe.archived_at == null ? new Date().toISOString() : null
    const result = await api.recipes.update(recipe.id, { archived_at })
    setSaving(false)
    if (!result.ok) { alert(`Couldn't ${archived_at ? 'archive' : 'unarchive'}: ${result.error}`); return }
    // Push the change up so the parent re-renders the row into the
    // archived bucket. router.refresh() alone wouldn't do it because
    // useState ignores new `initial` props after the initial mount.
    onLocalPatch({ archived_at })
  }

  async function deleteRecipe() {
    setMenuOpen(false)
    if (saving) return
    if (!window.confirm(`Delete recipe #${recipe.code} ${recipe.name}? This can't be undone.`)) return
    setSaving(true)
    const result = await api.recipes.delete(recipe.id)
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
          <span className="text-stone-400 text-xs font-mono shrink-0">#{recipe.code}</span>
          <input
            type="text"
            defaultValue={recipe.name}
            onBlur={e => {
              const v = e.target.value.trim()
              if (v && v !== recipe.name) saveScalar({ name: v })
            }}
            className="flex-1 min-w-0 rounded-lg border border-transparent hover:border-stone-200 focus:border-amber-700 px-2 py-1 text-base font-medium text-stone-800 bg-transparent focus:outline-none"
          />
          <MenuButton
            open={menuOpen}
            onToggle={() => setMenuOpen(o => !o)}
            onClose={() => setMenuOpen(false)}
            archived={!!archived}
            onToggleArchive={toggleArchive}
            onDelete={recipe.inUseCount === 0 ? deleteRecipe : null}
            saving={saving}
          />
        </div>

        <div className="grid grid-cols-2 gap-3 mt-2 text-sm">
          <PriceInput
            label="Retail"
            value={recipe.default_price}
            onSave={raw => saveScalar({ default_price: raw === '' ? null : Number(raw) })}
          />
          <PriceInput
            label="Wholesale"
            value={recipe.wholesale_price}
            onSave={raw => saveScalar({ wholesale_price: raw === '' ? null : Number(raw) })}
          />
        </div>

        {recipe.inUseCount > 0 && (
          <p className="mt-3 inline-flex items-center gap-1.5 text-xs text-stone-500">
            <Lock size={12} className="text-stone-400" aria-hidden />
            Used in <strong className="text-stone-700">{recipe.inUseCount}</strong>
            {' '}product{recipe.inUseCount === 1 ? '' : 's'}.
            <span className="text-stone-400">Edits here only affect future production.</span>
          </p>
        )}

        {/* Parts editor */}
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

function PriceInput({
  label, value, onSave,
}: {
  label: string
  value: number | null
  onSave: (raw: string) => void
}) {
  return (
    <label className="flex items-center gap-1">
      <span className="text-stone-500 text-xs w-16 shrink-0">{label}</span>
      <span className="text-stone-400 text-sm">$</span>
      <input
        type="number"
        inputMode="decimal"
        min="0"
        step="0.50"
        defaultValue={value ?? ''}
        onBlur={e => { if (priceChanged(e.target.value, value)) onSave(e.target.value) }}
        placeholder="—"
        className="flex-1 min-w-0 text-right rounded-lg border border-stone-200 px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-amber-700"
      />
    </label>
  )
}

function MenuButton({
  open, onToggle, onClose, archived, onToggleArchive, onDelete, saving,
}: {
  open:            boolean
  onToggle:        () => void
  onClose:         () => void
  archived:        boolean
  onToggleArchive: () => void
  // null when the recipe has at least one bread referencing it — delete
  // would orphan those bread rows via the FK SET NULL, so we only
  // expose the action when it's safe.
  onDelete:        (() => void) | null
  saving:          boolean
}) {
  return (
    <div className="relative shrink-0">
      <button
        type="button"
        onClick={onToggle}
        disabled={saving}
        aria-label="More actions"
        className="w-8 h-8 rounded-lg text-stone-500 active:bg-stone-50 flex items-center justify-center disabled:opacity-40"
      >
        <MoreVertical size={18} />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={onClose} />
          <div className="absolute right-0 top-9 z-20 bg-white border border-stone-200 rounded-lg shadow-md py-1 min-w-[10rem]">
            <button
              type="button"
              onClick={onToggleArchive}
              className="block w-full text-left px-3 py-1.5 text-sm text-stone-700 hover:bg-stone-50"
            >
              {archived ? 'Unarchive' : 'Archive'}
            </button>
            {onDelete && (
              <button
                type="button"
                onClick={onDelete}
                className="block w-full text-left px-3 py-1.5 text-sm text-red-600 hover:bg-red-50"
              >
                Delete
              </button>
            )}
          </div>
        </>
      )}
    </div>
  )
}

/**
 * Unsaved recipe card. Mirrors the saved RecipeCard layout (name +
 * retail/wholesale price + parts) but holds every field in local
 * state — nothing hits the server until the user clicks Save. On
 * success the parent appends the new row to the list; on failure the
 * error renders inline so the user can fix and retry without losing
 * what they typed.
 */
function RecipeDraftCard({
  ingredients, onSave, onCancel,
}: {
  ingredients: IngredientRow[]
  onSave: (draft: {
    name: string
    default_price: number | null
    wholesale_price: number | null
    parts: PartRow[]
  }) => Promise<void>
  onCancel: () => void
}) {
  const [name, setName]                   = useState('')
  const [defaultPrice, setDefaultPrice]   = useState('')
  const [wholesalePrice, setWholesalePrice] = useState('')
  const [parts, setParts]                 = useState<PartRow[]>([])
  const [saving, setSaving]               = useState(false)
  const [error, setError]                 = useState<string | null>(null)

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

  function parsePrice(raw: string): number | null {
    const trimmed = raw.trim()
    if (trimmed === '') return null
    const n = Number(trimmed)
    return Number.isNaN(n) || n < 0 ? null : n
  }

  async function save() {
    if (!name.trim() || saving) return
    setSaving(true); setError(null)
    try {
      await onSave({
        name:            name.trim(),
        default_price:   parsePrice(defaultPrice),
        wholesale_price: parsePrice(wholesalePrice),
        parts,
      })
      // Parent handles unmount; nothing else to do here.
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
            placeholder="Recipe name"
            autoFocus
            className="flex-1 min-w-0 rounded-lg border border-stone-200 px-2 py-1 text-base font-medium text-stone-800 bg-white focus:outline-none focus:ring-2 focus:ring-amber-700"
          />
        </div>

        <div className="grid grid-cols-2 gap-3 text-sm">
          <DraftPriceInput label="Retail"    value={defaultPrice}   onChange={setDefaultPrice}   />
          <DraftPriceInput label="Wholesale" value={wholesalePrice} onChange={setWholesalePrice} />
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
            {saving ? 'Saving…' : 'Save recipe'}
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

function DraftPriceInput({
  label, value, onChange,
}: {
  label: string
  value: string
  onChange: (v: string) => void
}) {
  return (
    <label className="flex items-center gap-1">
      <span className="text-stone-500 text-xs w-16 shrink-0">{label}</span>
      <span className="text-stone-400 text-sm">$</span>
      <input
        type="number"
        inputMode="decimal"
        min="0"
        step="0.50"
        value={value}
        onChange={e => onChange(e.target.value)}
        placeholder="—"
        className="flex-1 min-w-0 text-right rounded-lg border border-stone-200 px-2 py-1 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-amber-700"
      />
    </label>
  )
}

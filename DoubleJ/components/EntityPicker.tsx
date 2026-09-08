'use client'

import { useState, type ReactNode } from 'react'

export type EntityRef = { id: string; name: string }

/**
 * Generic search-and-create picker — the one implementation behind
 * `CustomerPicker`, `IngredientPicker`, and `StorePicker`. Those wrappers
 * supply the per-entity strings + row rendering; the controlled-input
 * shape and dropdown-with-create behavior live here.
 *
 * - Type to filter (case-insensitive substring, first 8 matches).
 * - "+ Create &laquo;name&raquo;" appears when no exact match exists.
 * - Picker collapses on blur if focus leaves the whole control.
 * - `clearOnSelect` resets the query after each pick (set true for
 *   add-to-list use cases like the parts editor; default keeps the
 *   picked name in the input for select-one forms like the new-order
 *   customer picker).
 * - `keepQueryOnCreate` leaves the raw typed text in the input after a
 *   "+ Create" instead of echoing the created entity's (trimmed) name
 *   back — CustomerPicker's historical behavior.
 */
export default function EntityPicker<T extends EntityRef>({
  value, valueLabel, entities, createEntity, onSelect,
  placeholder, label,
  clearOnSelect = false,
  keepQueryOnCreate = false,
  emptyText,
  renderItem,
  itemClassName,
}: {
  value: string | null
  valueLabel: string
  entities: T[]
  createEntity: (name: string) => Promise<EntityRef | null>
  onSelect: (id: string, name: string) => void
  placeholder: string
  label: string
  clearOnSelect?: boolean
  keepQueryOnCreate?: boolean
  /** Row shown when there are no entities and no query yet; omit for none. */
  emptyText?: string
  /** Custom row content (defaults to the entity name). */
  renderItem?: (entity: T) => ReactNode
  /** Extra classes for the row buttons (e.g. CustomerPicker's flex layout). */
  itemClassName?: string
}) {
  const [query, setQuery] = useState(valueLabel)
  const [open, setOpen]   = useState(false)
  const q = query.trim().toLowerCase()
  const matches = q
    ? entities.filter(e => e.name.toLowerCase().includes(q)).slice(0, 8)
    : entities.slice(0, 8)
  const exact = entities.find(e => e.name.toLowerCase() === q)

  function pick(id: string, name: string) {
    onSelect(id, name)
    setQuery(clearOnSelect ? '' : name)
    setOpen(false)
  }

  async function handleCreate() {
    const created = await createEntity(query)
    if (!created) return
    if (keepQueryOnCreate) { onSelect(created.id, created.name); setOpen(false) }
    else pick(created.id, created.name)
  }

  return (
    <div
      className="relative"
      onBlur={e => {
        // Close only when focus moves outside this picker (not between input ↔ list).
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setOpen(false)
      }}
    >
      <label className="block">
        <span className="text-stone-500 text-xs">{label}</span>
        <input
          type="text"
          value={query}
          onFocus={() => setOpen(true)}
          onChange={e => { setQuery(e.target.value); setOpen(true) }}
          placeholder={value ? valueLabel : placeholder}
          className="w-full rounded-lg border border-stone-200 px-2 py-1.5 text-sm text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-700"
        />
      </label>
      {open && (
        <div className="absolute z-10 mt-1 left-0 right-0 bg-white rounded-xl border border-stone-200 shadow-lg max-h-64 overflow-y-auto">
          <ul>
            {matches.map(entity => (
              <li key={entity.id}>
                <button
                  type="button"
                  onClick={() => pick(entity.id, entity.name)}
                  className={`w-full text-left px-3 py-2 text-sm hover:bg-stone-50${itemClassName ? ` ${itemClassName}` : ''}`}
                >
                  {renderItem ? renderItem(entity) : entity.name}
                </button>
              </li>
            ))}
            {q && !exact && (
              <li>
                <button
                  type="button"
                  onClick={handleCreate}
                  className="w-full text-left px-3 py-2 text-sm text-amber-800 font-medium hover:bg-amber-50"
                >
                  + Create &ldquo;{query}&rdquo;
                </button>
              </li>
            )}
            {matches.length === 0 && !q && emptyText && (
              <li className="px-3 py-2 text-sm text-stone-400">{emptyText}</li>
            )}
          </ul>
        </div>
      )}
    </div>
  )
}

'use client'

import { useState } from 'react'

export type ProductRef = { id: string; name: string }

/**
 * Search picker for products — used to pick a sub-product component in an
 * assembled product's bill-of-materials. Mirrors IngredientPicker's UX but
 * without a "+ Create" affordance (you build products on the products page,
 * not inline from a BOM row).
 */
export default function ProductPicker({
  value, valueLabel, products, onSelect,
  placeholder = 'Search product…',
  label = 'Product',
}: {
  value: string | null
  valueLabel: string
  products: ProductRef[]
  onSelect: (id: string, name: string) => void
  placeholder?: string
  label?: string
}) {
  const [query, setQuery] = useState(valueLabel)
  const [open, setOpen]   = useState(false)
  const q = query.trim().toLowerCase()
  const matches = q
    ? products.filter(p => p.name.toLowerCase().includes(q)).slice(0, 8)
    : products.slice(0, 8)

  function pick(id: string, name: string) {
    onSelect(id, name)
    setQuery(name)
    setOpen(false)
  }

  return (
    <div
      className="relative"
      onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOpen(false) }}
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
            {matches.map(p => (
              <li key={p.id}>
                <button
                  type="button"
                  onClick={() => pick(p.id, p.name)}
                  className="w-full text-left px-3 py-2 text-sm hover:bg-stone-50"
                >
                  {p.name}
                </button>
              </li>
            ))}
            {matches.length === 0 && (
              <li className="px-3 py-2 text-sm text-stone-400">No matching products.</li>
            )}
          </ul>
        </div>
      )}
    </div>
  )
}

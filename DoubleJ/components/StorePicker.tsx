'use client'

import EntityPicker from '@/components/EntityPicker'

export type StoreRef = { id: string; name: string }

/**
 * Search-and-create picker for stores — `EntityPicker` with store
 * strings, same API as `IngredientPicker`. Used by the receipt form
 * header.
 */
export default function StorePicker({
  value, valueLabel, stores, createStore, onSelect,
  placeholder = 'Search or type new store…',
  label = 'Store',
  clearOnSelect = false,
}: {
  value: string | null
  valueLabel: string
  stores: StoreRef[]
  createStore: (name: string) => Promise<StoreRef | null>
  onSelect: (id: string, name: string) => void
  placeholder?: string
  label?: string
  clearOnSelect?: boolean
}) {
  return (
    <EntityPicker
      value={value}
      valueLabel={valueLabel}
      entities={stores}
      createEntity={createStore}
      onSelect={onSelect}
      placeholder={placeholder}
      label={label}
      clearOnSelect={clearOnSelect}
      emptyText="No stores yet — type to create one."
    />
  )
}

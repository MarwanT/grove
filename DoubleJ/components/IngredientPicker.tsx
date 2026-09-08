'use client'

import EntityPicker from '@/components/EntityPicker'

export type IngredientRef = { id: string; name: string }

/**
 * Search-and-create picker for ingredients — `EntityPicker` with
 * ingredient strings. Used by the recipe + flour-composition parts
 * editors (with `clearOnSelect` for add-to-list use) and the product
 * BOM editor.
 */
export default function IngredientPicker({
  value, valueLabel, ingredients, createIngredient, onSelect,
  placeholder = 'Search or type new ingredient…',
  label = 'Ingredient',
  clearOnSelect = false,
}: {
  value: string | null
  valueLabel: string
  ingredients: IngredientRef[]
  createIngredient: (name: string) => Promise<IngredientRef | null>
  onSelect: (id: string, name: string) => void
  placeholder?: string
  label?: string
  clearOnSelect?: boolean
}) {
  return (
    <EntityPicker
      value={value}
      valueLabel={valueLabel}
      entities={ingredients}
      createEntity={createIngredient}
      onSelect={onSelect}
      placeholder={placeholder}
      label={label}
      clearOnSelect={clearOnSelect}
      emptyText="No ingredients yet — type to create one."
    />
  )
}

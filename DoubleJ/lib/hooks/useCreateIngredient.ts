'use client'

import { api } from '@/lib/api/client'
import { makeCreateHook } from '@/lib/hooks/useCreateEntity'

export type CreatedIngredient = {
  id:   string
  name: string
}

/** "+ Create" hook for the IngredientPicker: `POST /api/ingredients`. */
export const useCreateIngredient = makeCreateHook(
  'ingredient',
  api.ingredients.create,
  (d): CreatedIngredient => ({ id: d.ingredient.id, name: d.ingredient.name }),
)

'use client'

import { api } from '@/lib/api/client'
import { makeCreateHook } from '@/lib/hooks/useCreateEntity'

export type CreatedStore = {
  id:   string
  name: string
}

/** "+ Create" hook for the StorePicker: `POST /api/stores`. */
export const useCreateStore = makeCreateHook(
  'store',
  api.stores.create,
  (d): CreatedStore => ({ id: d.store.id, name: d.store.name }),
)

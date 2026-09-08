'use client'

import { useCallback } from 'react'
import type { ApiResult } from '@/lib/api/client'

export type CreatedEntity = { id: string; name: string }

/**
 * Factory behind `useCreateCustomer` / `useCreateIngredient` /
 * `useCreateStore` — the "+ Create" affordance shared by the entity
 * pickers. The produced hook trims the name, calls the given create
 * endpoint, reports failures through the supplied setter (so each call
 * site keeps its own error display), and returns the plucked entity on
 * success — or null when the name was blank or the API rejected.
 */
export function makeCreateHook<D, T extends CreatedEntity>(
  noun:   string,
  create: (body: { name: string }) => Promise<ApiResult<D>>,
  pluck:  (data: D) => T,
) {
  return function useCreateEntity(setError: (msg: string) => void) {
    return useCallback(async (rawName: string): Promise<T | null> => {
      const name = rawName.trim()
      if (!name) return null
      const result = await create({ name })
      if (!result.ok) { setError(`Couldn't create ${noun}: ${result.error}`); return null }
      return pluck(result.data)
    }, [setError])
  }
}

'use client'

import { api } from '@/lib/api/client'
import { makeCreateHook } from '@/lib/hooks/useCreateEntity'
import type { CustomerKind } from '@/lib/types'

export type CreatedCustomer = {
  id:   string
  name: string
  kind: CustomerKind
}

/** "+ Create" hook for the CustomerPicker: `POST /api/customers`. */
export const useCreateCustomer = makeCreateHook(
  'customer',
  api.customers.create,
  (d): CreatedCustomer => d.customer,
)

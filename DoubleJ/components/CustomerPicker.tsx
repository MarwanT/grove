'use client'

import type { CustomerKind } from '@/lib/types'
import EntityPicker from '@/components/EntityPicker'
import KindChip from '@/components/KindChip'

export type CustomerRef = { id: string; name: string; kind?: CustomerKind; code?: number }

/**
 * Search-and-create picker for customers — `EntityPicker` with customer
 * rows (#code + name, kind chip for non-individuals).
 */
export default function CustomerPicker({
  value, valueLabel, customers, createCustomer, onSelect, placeholder = 'Search or type new name…',
}: {
  value: string | null
  valueLabel: string
  customers: CustomerRef[]
  createCustomer: (name: string) => Promise<CustomerRef | null>
  onSelect: (id: string, name: string) => void
  placeholder?: string
}) {
  return (
    <EntityPicker
      value={value}
      valueLabel={valueLabel}
      entities={customers}
      createEntity={createCustomer}
      onSelect={onSelect}
      placeholder={placeholder}
      label="Customer"
      keepQueryOnCreate
      itemClassName="flex items-center justify-between gap-2"
      renderItem={c => (
        <>
          <span className="flex items-center gap-2 min-w-0">
            {c.code != null && <span className="text-stone-400 text-xs font-mono shrink-0">#{c.code}</span>}
            <span className="truncate">{c.name}</span>
          </span>
          {c.kind && c.kind !== 'individual' && <KindChip kind={c.kind} compact />}
        </>
      )}
    />
  )
}

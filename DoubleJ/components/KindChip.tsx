import type { CustomerKind } from '@/lib/types'

const KIND_STYLES: Record<CustomerKind, { label: string; cls: string }> = {
  individual: { label: 'Individual', cls: 'bg-stone-100 text-stone-700' },
  internal:   { label: 'Internal',   cls: 'bg-amber-50 text-amber-800' },
  wholesale:  { label: 'Wholesale',  cls: 'bg-emerald-50 text-emerald-800' },
  staff:      { label: 'Staff',      cls: 'bg-violet-50 text-violet-800' },
}

/**
 * Tiny pill rendering the customer kind. Default kind ('individual') is
 * intentionally muted so wholesale / internal / staff stand out at a glance.
 * Pass `compact` to drop the padding for tight rows.
 */
export default function KindChip({ kind, compact = false }: { kind: CustomerKind; compact?: boolean }) {
  const { label, cls } = KIND_STYLES[kind]
  const padding = compact ? 'px-1.5 py-0' : 'px-2 py-0.5'
  return (
    <span className={`inline-block text-xs ${padding} rounded-full font-medium ${cls}`}>
      {label}
    </span>
  )
}

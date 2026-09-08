'use client'

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { X } from 'lucide-react'
import { api } from '@/lib/api/client'
import { useCreateCustomer } from '@/lib/hooks/useCreateCustomer'
import CustomerPicker from '@/components/CustomerPicker'
import KindChip from '@/components/KindChip'
import type { CustomerKind } from '@/lib/types'
import type { CustomerRefRow } from '@/lib/queries/reference'

type FieldKey = 'name' | 'phone' | 'email' | 'address' | 'notes' | 'kind'

const FIELD_LABELS: Record<FieldKey, string> = {
  name:    'Name',
  phone:   'Phone',
  email:   'Email',
  address: 'Address',
  notes:   'Notes',
  kind:    'Kind',
}

type CustomerFull = {
  id: string; code: number; name: string
  phone: string | null; email: string | null; address: string | null
  notes: string | null; kind: CustomerKind
}

/**
 * Merge source -> target. Workflow:
 * 1. Pick the target customer (CustomerPicker filtered to active rows
 *    minus source).
 * 2. For each field that differs between source and target, show a
 *    Source / Target / Custom radio with a sensible default.
 *    Fields where both sides match are hidden.
 * 3. Submit -> POST /api/customers/[id]/merge -> route to target.
 */
export default function MergeDialog({
  source, customers, onClose,
}: {
  source:    CustomerFull
  customers: CustomerRefRow[]    // active, excludes source already
  onClose:   () => void
}) {
  const router    = useRouter()
  const [targetId, setTargetId]     = useState<string | null>(null)
  const [targetName, setTargetName] = useState('')
  const [target, setTarget]         = useState<CustomerFull | null>(null)
  const [loadingTarget, setLoadingTarget] = useState(false)
  // Per-field choice + custom-typed value.
  const [choices, setChoices] = useState<Partial<Record<FieldKey, 'source' | 'target' | 'custom'>>>({})
  const [custom,  setCustom]  = useState<Partial<Record<FieldKey, string>>>({})
  const [submitting, setSubmitting] = useState(false)
  const [error,      setError]      = useState<string | null>(null)
  const createCustomer = useCreateCustomer(setError)

  async function pickTarget(id: string, name: string) {
    setTargetId(id); setTargetName(name)
    setLoadingTarget(true)
    const result = await api.customers.get(id)
    setLoadingTarget(false)
    if (!result.ok) { setError("Couldn't load target customer."); return }
    const data = result.data.customer
    setTarget(data as CustomerFull)
    // Auto-pick defaults: if one side is empty and the other isn't, default to filled.
    const next: Partial<Record<FieldKey, 'source' | 'target' | 'custom'>> = {}
    for (const k of Object.keys(FIELD_LABELS) as FieldKey[]) {
      const s = source[k]
      const t = (data as CustomerFull)[k]
      if (s === t) continue
      if (!s && t)  next[k] = 'target'
      else if (s && !t) next[k] = 'source'
      // both filled but different → no default; user picks
    }
    setChoices(next)
  }

  // Fields that actually differ between the two customers. Same-on-both
  // fields are auto-resolved silently — no row shown.
  const differing = useMemo(() => {
    if (!target) return [] as FieldKey[]
    return (Object.keys(FIELD_LABELS) as FieldKey[]).filter(k => source[k] !== target[k])
  }, [source, target])

  // True when every differing field has a chosen value (or custom non-empty).
  const allResolved = differing.every(k => {
    const c = choices[k]
    if (!c) return false
    if (c === 'custom') return (custom[k] ?? '').trim() !== ''
    return true
  })

  function resolved(k: FieldKey): string | null {
    const c = choices[k]
    if (c === 'source') return (source[k] as string | null) ?? null
    if (c === 'target') return (target?.[k] as string | null) ?? null
    if (c === 'custom') {
      const v = (custom[k] ?? '').trim()
      return v === '' ? null : v
    }
    return null
  }

  async function submit() {
    if (!targetId || !target || submitting || !allResolved) return
    setSubmitting(true); setError(null)
    // Only send fields the user explicitly picked (i.e., differing ones).
    // Matching fields stay on the target unchanged.
    const fields: Record<string, string | null> = {}
    for (const k of differing) {
      fields[k] = resolved(k)
    }
    const result = await api.customers.merge(source.id, { targetId, fields: fields as never })
    setSubmitting(false)
    if (!result.ok) { setError(result.error); return }
    onClose()
    router.push(`/settings/customers/${result.data.targetId}`)
    router.refresh()
  }

  function ChoiceRow({ field }: { field: FieldKey }) {
    const sVal = source[field]
    const tVal = target?.[field]
    const choice = choices[field]
    // `kind` is a closed enum — Custom doesn't apply (a typed value
    // would just trip the server-side enum validator). For every other
    // field a free-text Custom is allowed.
    const allowCustom = field !== 'kind'
    return (
      <div className="border border-stone-100 rounded-lg p-3 space-y-2">
        <p className="text-xs font-semibold text-stone-700">{FIELD_LABELS[field]}</p>
        <div className="grid grid-cols-2 gap-2 text-xs">
          <label className={`border rounded-md px-2 py-1.5 cursor-pointer ${choice === 'source' ? 'border-amber-700 bg-amber-50' : 'border-stone-200 bg-white'}`}>
            <input
              type="radio" name={`fld-${field}`} className="mr-1 accent-amber-700"
              checked={choice === 'source'}
              onChange={() => setChoices(c => ({ ...c, [field]: 'source' }))}
            />
            <span className="text-stone-500">Source</span>
            <FieldValue v={sVal} field={field} />
          </label>
          <label className={`border rounded-md px-2 py-1.5 cursor-pointer ${choice === 'target' ? 'border-amber-700 bg-amber-50' : 'border-stone-200 bg-white'}`}>
            <input
              type="radio" name={`fld-${field}`} className="mr-1 accent-amber-700"
              checked={choice === 'target'}
              onChange={() => setChoices(c => ({ ...c, [field]: 'target' }))}
            />
            <span className="text-stone-500">Target</span>
            <FieldValue v={tVal as string | CustomerKind | null | undefined} field={field} />
          </label>
        </div>
        {allowCustom && (
          <label className={`block border rounded-md px-2 py-1.5 ${choice === 'custom' ? 'border-amber-700 bg-amber-50' : 'border-stone-200 bg-white'}`}>
            <span className="text-stone-500 text-xs inline-flex items-center gap-1">
              <input
                type="radio" name={`fld-${field}`} className="accent-amber-700"
                checked={choice === 'custom'}
                onChange={() => setChoices(c => ({ ...c, [field]: 'custom' }))}
              />
              Custom
            </span>
            <input
              type="text"
              value={custom[field] ?? ''}
              onFocus={() => setChoices(c => ({ ...c, [field]: 'custom' }))}
              onChange={e => setCustom(cu => ({ ...cu, [field]: e.target.value }))}
              placeholder="Type a value…"
              className="mt-1 w-full rounded-md border border-stone-200 px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-amber-700"
            />
          </label>
        )}
      </div>
    )
  }

  return (
    <div
      role="dialog" aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={e => { if (e.target === e.currentTarget) onClose() }}
    >
      <div className="bg-white rounded-2xl shadow-xl max-w-lg w-full max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between px-4 py-3 border-b border-stone-100">
          <h2 className="text-base font-semibold text-stone-800">
            Merge #{source.code} {source.name} into…
          </h2>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1 text-stone-400 active:text-stone-600">
            <X size={18} />
          </button>
        </div>

        <div className="overflow-y-auto p-4 space-y-4">
          {!targetId && (
            <>
              <p className="text-stone-500 text-xs">
                Pick the canonical customer. Source orders and subscriptions move to the target;
                the source row is archived with a pointer back so history stays intact.
              </p>
              <CustomerPicker
                value={null} valueLabel=""
                customers={customers}
                createCustomer={createCustomer}
                onSelect={pickTarget}
              />
            </>
          )}

          {targetId && loadingTarget && <p className="text-stone-400 text-sm">Loading target customer…</p>}

          {target && (
            <>
              <div className="flex items-center justify-between text-sm border-b border-stone-100 pb-2">
                <span className="text-stone-500">
                  Target: <strong className="text-stone-800">#{target.code} {target.name}</strong>
                </span>
                <button
                  type="button"
                  onClick={() => { setTargetId(null); setTarget(null); setChoices({}); setCustom({}) }}
                  className="text-xs text-stone-500 underline"
                >
                  Change
                </button>
              </div>

              {differing.length === 0 ? (
                <p className="text-stone-500 text-sm">
                  All fields match — nothing to resolve. The merge will retarget orders + subscriptions
                  and archive the source.
                </p>
              ) : (
                <div className="space-y-2">
                  {differing.map(f => <ChoiceRow key={f} field={f} />)}
                </div>
              )}
            </>
          )}

          {error && <p className="text-sm text-red-600 bg-red-50 rounded-lg px-3 py-2">{error}</p>}
        </div>

        <div className="flex gap-2 px-4 py-3 border-t border-stone-100">
          <button
            type="button" onClick={onClose} disabled={submitting}
            className="flex-1 py-2 rounded-lg border border-stone-200 text-stone-700 text-sm font-medium active:bg-stone-50"
          >
            Cancel
          </button>
          <button
            type="button" onClick={submit}
            disabled={submitting || !target || !allResolved}
            className="flex-1 py-2 rounded-lg bg-amber-800 text-white text-sm font-semibold active:bg-amber-900 disabled:opacity-50"
          >
            {submitting ? 'Merging…' : 'Confirm merge'}
          </button>
        </div>
      </div>
    </div>
  )
}

function FieldValue({ v, field }: { v: string | CustomerKind | null | undefined; field: FieldKey }) {
  if (v == null || v === '') return <span className="block text-stone-400 italic">empty</span>
  if (field === 'kind') return <span className="block mt-0.5"><KindChip kind={v as CustomerKind} compact /></span>
  return <span className="block text-stone-700 truncate">{v as string}</span>
}

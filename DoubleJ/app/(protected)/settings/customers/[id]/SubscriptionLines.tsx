'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Plus, Trash2, Pause, Play } from 'lucide-react'
import { api } from '@/lib/api/client'
import type { SubscriptionLine, RefRow } from './page'

type Props = {
  customerId: string
  lines: SubscriptionLine[]
  products: RefRow[]
}

/** snake_case row fields → the camelCase the API expects. */
function toApiFields(fields: Partial<SubscriptionLine>) {
  return {
    defaultType:               fields.default_type,
    defaultFlourCompositionId: fields.default_flour_composition_id,
    defaultRecipeId:           fields.default_recipe_id,
    defaultProductId:          fields.default_product_id,
    defaultQuantity:           fields.default_quantity,
    active:                    fields.active,
    note:                      fields.note,
  }
}

export default function SubscriptionLines({ customerId, lines: initial, products }: Props) {
  const router = useRouter()
  const [lines, setLines] = useState(initial)
  const [busyId, setBusyId] = useState<string | null>(null)

  async function patch(id: string, fields: Partial<SubscriptionLine>) {
    setBusyId(id)
    setLines(ls => ls.map(l => l.id === id ? { ...l, ...fields } : l))
    const result = await api.customerSubscriptions.update(id, toApiFields(fields))
    setBusyId(null)
    if (!result.ok) {
      alert(`Couldn't save: ${result.error}`)
      router.refresh()
    }
  }

  async function addLine() {
    const result = await api.customerSubscriptions.create({
      customerId, defaultQuantity: 1, active: true,
    })
    if (!result.ok) { alert(result.error); return }
    setLines(ls => [...ls, result.data.line as SubscriptionLine])
  }

  async function remove(id: string) {
    if (!confirm('Delete this subscription line?')) return
    setBusyId(id)
    const result = await api.customerSubscriptions.delete(id)
    setBusyId(null)
    if (!result.ok) { alert(result.error); return }
    setLines(ls => ls.filter(l => l.id !== id))
  }

  return (
    <>
      <ul className="space-y-3">
        {lines.map(line => (
          <li
            key={line.id}
            className={`bg-white rounded-2xl border shadow-sm p-3 ${line.active ? 'border-stone-100' : 'border-stone-200 opacity-60'}`}
          >
            <div className="grid grid-cols-2 gap-2 mb-2">
              <LabeledSelect
                label="Product"
                value={line.default_product_id ?? ''}
                onChange={v => patch(line.id, { default_product_id: v || null })}
                options={[{ value: '', label: '— none —' }, ...products.map(p => ({ value: p.id, label: p.name }))]}
              />
              <LabeledNumber
                label="Quantity"
                value={line.default_quantity}
                onChange={n => patch(line.id, { default_quantity: n })}
              />
            </div>

            <input
              type="text"
              placeholder="Note (optional)"
              defaultValue={line.note ?? ''}
              onBlur={e => {
                const v = e.target.value || null
                if (v !== line.note) patch(line.id, { note: v })
              }}
              className="w-full rounded-lg border border-stone-200 px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-amber-700"
            />

            <div className="flex gap-2 mt-3">
              <button
                onClick={() => patch(line.id, { active: !line.active })}
                disabled={busyId === line.id}
                className="flex-1 flex items-center justify-center gap-1.5 py-2 rounded-xl border border-stone-200 text-stone-700 text-sm font-medium disabled:opacity-50"
              >
                {line.active ? <><Pause size={14} /> Pause</> : <><Play size={14} /> Resume</>}
              </button>
              <button
                onClick={() => remove(line.id)}
                disabled={busyId === line.id}
                className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-red-100 text-red-700 text-sm font-medium disabled:opacity-50"
              >
                <Trash2 size={14} />
              </button>
            </div>
          </li>
        ))}
        {lines.length === 0 && (
          <p className="text-center text-stone-400 py-6">No subscription lines yet.</p>
        )}
      </ul>

      <button
        onClick={addLine}
        className="w-full mt-4 flex items-center justify-center gap-2 py-3 rounded-xl border border-dashed border-stone-300 text-stone-600 text-sm font-medium active:bg-stone-50"
      >
        <Plus size={16} /> Add subscription line
      </button>
    </>
  )
}

function LabeledSelect({
  label, value, onChange, options,
}: {
  label: string
  value: string
  onChange: (v: string) => void
  options: { value: string; label: string }[]
}) {
  return (
    <label className="block">
      <span className="text-stone-500 text-xs">{label}</span>
      <select
        value={value}
        onChange={e => onChange(e.target.value)}
        className="block w-full rounded-lg border border-stone-200 px-2 py-1.5 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-amber-700"
      >
        {options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  )
}

function LabeledNumber({
  label, value, onChange,
}: {
  label: string
  value: number
  onChange: (n: number) => void
}) {
  return (
    <label className="block">
      <span className="text-stone-500 text-xs">{label}</span>
      <input
        type="number"
        inputMode="numeric"
        min={1}
        defaultValue={value}
        onBlur={e => {
          const n = Number(e.target.value)
          if (!Number.isNaN(n) && n > 0 && n !== value) onChange(n)
        }}
        className="block w-full rounded-lg border border-stone-200 px-2 py-1.5 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-amber-700"
      />
    </label>
  )
}

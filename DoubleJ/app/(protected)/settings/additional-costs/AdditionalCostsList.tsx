'use client'

import { useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { api } from '@/lib/api/client'
import type { OverheadRole } from '@/lib/types'
import type { AdditionalCostRow } from '@/lib/queries/reference'

const ROLES: { value: OverheadRole; label: string }[] = [
  { value: 'overhead',    label: 'Overhead (bakery expense)' },
  { value: 'kneader',     label: 'Kneader fee (split among kneaders)' },
  { value: 'baker',       label: 'Baker fee (split among bakers)' },
  { value: 'order_taker', label: 'Order taker (credited to order taker)' },
]

export default function AdditionalCostsList({ rows: initial }: { rows: AdditionalCostRow[] }) {
  const [rows, setRows] = useState(initial)
  const [busyId, setBusyId] = useState<string | null>(null)

  async function patch(id: string, fields: Partial<AdditionalCostRow>) {
    setBusyId(id)
    setRows(rs => rs.map(r => r.id === id ? { ...r, ...fields } : r))
    const result = await api.additionalCosts.update(id, {
      label:         fields.label,
      amountPerLoaf: fields.amount_per_loaf,
      displayed:     fields.displayed,
      role:          fields.role,
    })
    setBusyId(null)
    if (!result.ok) {
      alert(`Couldn't save: ${result.error}`)
      setRows(initial)   // optimistic update failed — fall back to the server's last word
    }
  }

  async function addRow() {
    const result = await api.additionalCosts.create({
      label: 'New cost', amountPerLoaf: 0, displayed: true, role: 'overhead',
    })
    if (!result.ok) { alert(result.error); return }
    setRows(rs => [...rs, result.data.row as AdditionalCostRow])
  }

  async function remove(id: string) {
    if (!confirm('Delete this cost? Historical snapshots stay intact.')) return
    setBusyId(id)
    const result = await api.additionalCosts.delete(id)
    setBusyId(null)
    if (!result.ok) { alert(result.error); return }
    setRows(rs => rs.filter(r => r.id !== id))
  }

  return (
    <>
      <ul className="space-y-3">
        {rows.map(r => (
          <li key={r.id} className="bg-white rounded-2xl border border-stone-100 shadow-sm p-3">
            <div className="grid grid-cols-2 gap-2 mb-2">
              <label className="block col-span-2">
                <span className="text-stone-500 text-xs">Label</span>
                <input
                  type="text"
                  defaultValue={r.label}
                  onBlur={e => {
                    const v = e.target.value.trim()
                    if (v && v !== r.label) patch(r.id, { label: v })
                  }}
                  className="block w-full rounded-lg border border-stone-200 px-2 py-1.5 text-sm bg-white text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-700"
                  disabled={busyId === r.id}
                />
              </label>
              <label className="block">
                <span className="text-stone-500 text-xs">Amount / loaf</span>
                <div className="flex items-center gap-1">
                  <span className="text-stone-400 text-sm">$</span>
                  <input
                    type="number"
                    inputMode="decimal"
                    min={0}
                    step="0.25"
                    defaultValue={r.amount_per_loaf}
                    onBlur={e => {
                      const n = Number(e.target.value)
                      if (!Number.isNaN(n) && n >= 0 && n !== r.amount_per_loaf) patch(r.id, { amount_per_loaf: n })
                    }}
                    className="w-full rounded-lg border border-stone-200 px-2 py-1.5 text-sm bg-white text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-700"
                    disabled={busyId === r.id}
                  />
                </div>
              </label>
              <label className="block">
                <span className="text-stone-500 text-xs">Role</span>
                <select
                  value={r.role}
                  onChange={e => patch(r.id, { role: e.target.value as OverheadRole })}
                  className="block w-full rounded-lg border border-stone-200 px-2 py-1.5 text-sm bg-white text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-700"
                  disabled={busyId === r.id}
                >
                  {ROLES.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              </label>
            </div>

            <div className="flex items-center justify-between gap-2 pt-2 border-t border-stone-100">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={r.displayed}
                  onChange={e => patch(r.id, { displayed: e.target.checked })}
                  disabled={busyId === r.id}
                  className="w-4 h-4 accent-amber-800"
                />
                <span className="text-sm text-stone-700">Displayed in customer-facing cost</span>
              </label>
              <button
                onClick={() => remove(r.id)}
                disabled={busyId === r.id}
                className="px-3 py-1.5 rounded-lg border border-red-100 text-red-700 text-sm"
                aria-label="Delete"
              >
                <Trash2 size={14} />
              </button>
            </div>
          </li>
        ))}
        {rows.length === 0 && (
          <p className="text-center text-stone-400 py-6">No additional costs yet.</p>
        )}
      </ul>

      <button
        onClick={addRow}
        className="w-full mt-4 flex items-center justify-center gap-2 py-3 rounded-xl border border-dashed border-stone-300 text-stone-600 text-sm font-medium active:bg-stone-50"
      >
        <Plus size={16} /> Add cost
      </button>
    </>
  )
}

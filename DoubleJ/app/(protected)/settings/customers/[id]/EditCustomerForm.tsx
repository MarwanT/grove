'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import type { CustomerKind } from '@/lib/types'
import { api } from '@/lib/api/client'

const KIND_OPTIONS: { value: CustomerKind; label: string; hint: string }[] = [
  { value: 'individual', label: 'Individual', hint: 'A regular paying customer' },
  { value: 'internal',   label: 'Internal',   hint: 'Mallool inventory pending sale or own use' },
  { value: 'wholesale',  label: 'Wholesale',  hint: 'A point-of-sale / grocery partner' },
  { value: 'staff',      label: 'Staff',      hint: 'A baker eating what they baked' },
]

/**
 * Inline edit form for the basic customer fields. Drops the customer
 * detail page into edit mode when the user taps "Edit".
 */
export default function EditCustomerForm({
  id, initialName, initialPhone, initialEmail, initialAddress, initialNotes, initialKind,
}: {
  id:           string
  initialName:    string
  initialPhone:   string | null
  initialEmail:   string | null
  initialAddress: string | null
  initialNotes:   string | null
  initialKind:    CustomerKind
}) {
  const router = useRouter()
  const [editing, setEditing] = useState(false)
  const [loading, setLoading] = useState(false)

  const [name,    setName]    = useState(initialName)
  const [phone,   setPhone]   = useState(initialPhone   ?? '')
  const [email,   setEmail]   = useState(initialEmail   ?? '')
  const [address, setAddress] = useState(initialAddress ?? '')
  const [notes,   setNotes]   = useState(initialNotes   ?? '')
  const [kind,    setKind]    = useState<CustomerKind>(initialKind)

  function reset() {
    setName(initialName)
    setPhone(initialPhone     ?? '')
    setEmail(initialEmail     ?? '')
    setAddress(initialAddress ?? '')
    setNotes(initialNotes     ?? '')
    setKind(initialKind)
    setEditing(false)
  }

  async function save() {
    if (loading) return
    setLoading(true)
    const result = await api.customers.update(id, {
      name,
      phone:   phone.trim()   ? phone.trim()   : null,
      email:   email.trim()   ? email.trim()   : null,
      address: address.trim() ? address.trim() : null,
      notes:   notes.trim()   ? notes.trim()   : null,
      kind,
    })
    setLoading(false)
    if (!result.ok) { alert(`Couldn't save: ${result.error}`); return }
    setEditing(false)
    router.refresh()
  }

  if (!editing) {
    return (
      <button
        type="button"
        onClick={() => setEditing(true)}
        className="text-xs font-medium text-amber-800 active:text-amber-900"
      >
        Edit details
      </button>
    )
  }

  return (
    <div className="mt-2 space-y-3 bg-stone-50 rounded-xl border border-stone-200 p-3">
      <label className="block">
        <span className="text-stone-500 text-xs">Name</span>
        <input
          type="text"
          value={name}
          onChange={e => setName(e.target.value)}
          className="w-full rounded-lg border border-stone-200 px-2 py-1.5 text-sm bg-white text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-700"
        />
      </label>

      <label className="block">
        <span className="text-stone-500 text-xs">Phone</span>
        <input
          type="tel"
          value={phone}
          onChange={e => setPhone(e.target.value)}
          className="w-full rounded-lg border border-stone-200 px-2 py-1.5 text-sm bg-white text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-700"
        />
      </label>

      <label className="block">
        <span className="text-stone-500 text-xs">Email</span>
        <input
          type="email"
          value={email}
          onChange={e => setEmail(e.target.value)}
          className="w-full rounded-lg border border-stone-200 px-2 py-1.5 text-sm bg-white text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-700"
        />
      </label>

      <label className="block">
        <span className="text-stone-500 text-xs">Address</span>
        <textarea
          rows={2}
          value={address}
          onChange={e => setAddress(e.target.value)}
          className="w-full rounded-lg border border-stone-200 px-2 py-1.5 text-sm bg-white text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-700"
        />
      </label>

      <label className="block">
        <span className="text-stone-500 text-xs">Notes</span>
        <textarea
          rows={3}
          value={notes}
          onChange={e => setNotes(e.target.value)}
          className="w-full rounded-lg border border-stone-200 px-2 py-1.5 text-sm bg-white text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-700"
        />
      </label>

      <fieldset className="space-y-1">
        <legend className="text-stone-500 text-xs mb-1">Kind</legend>
        {KIND_OPTIONS.map(opt => (
          <label
            key={opt.value}
            className={`flex items-start gap-2 rounded-lg border px-2.5 py-1.5 text-sm cursor-pointer
              ${kind === opt.value ? 'border-amber-700 bg-amber-50' : 'border-stone-200 bg-white'}`}
          >
            <input
              type="radio"
              name="kind"
              value={opt.value}
              checked={kind === opt.value}
              onChange={() => setKind(opt.value)}
              className="mt-0.5 accent-amber-700"
            />
            <span>
              <span className="font-medium text-stone-800">{opt.label}</span>
              <span className="block text-stone-500 text-xs">{opt.hint}</span>
            </span>
          </label>
        ))}
      </fieldset>

      <div className="flex gap-2 pt-1">
        <button
          type="button"
          onClick={save}
          disabled={loading || !name.trim()}
          className="flex-1 py-2 rounded-lg bg-amber-800 text-white font-semibold text-sm active:bg-amber-900 disabled:opacity-50"
        >
          {loading ? 'Saving…' : 'Save'}
        </button>
        <button
          type="button"
          onClick={reset}
          disabled={loading}
          className="px-4 py-2 rounded-lg border border-stone-200 text-stone-700 text-sm active:bg-stone-50"
        >
          Cancel
        </button>
      </div>
    </div>
  )
}

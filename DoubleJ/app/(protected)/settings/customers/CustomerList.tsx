'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { Search, ChevronRight, Repeat, GitMerge, Plus } from 'lucide-react'
import KindChip from '@/components/KindChip'
import { api } from '@/lib/api/client'
import type { CustomerRow } from './page'

export default function CustomerList({ customers: initial }: { customers: CustomerRow[] }) {
  const [customers, setCustomers] = useState(initial)
  const [query, setQuery] = useState('')
  const [showArchived, setShowArchived] = useState(false)
  const [adding, setAdding]     = useState(false)
  const [newName, setNewName]   = useState('')
  const [creating, setCreating] = useState(false)
  const q = query.trim().toLowerCase()

  // Index every customer by id so archived rows can show "→ Merged into
  // Target #N name" without an extra query.
  const byId = useMemo(
    () => new Map(customers.map(c => [c.id, { code: c.code, name: c.name }])),
    [customers],
  )

  const active   = customers.filter(c => c.archived_at == null)
  const archived = customers.filter(c => c.archived_at != null)

  async function createCustomer() {
    const name = newName.trim()
    if (!name || creating) return
    setCreating(true)
    const result = await api.customers.create({ name })
    setCreating(false)
    if (!result.ok) { alert(`Couldn't create: ${result.error}`); return }
    // Append with an empty subs list so it renders immediately;
    // router.refresh alone wouldn't update useState's initial.
    setCustomers(cs => [...cs, { ...result.data.customer, customer_subscriptions: [{ count: 0 }] }])
    setNewName('')
    setAdding(false)
  }

  const filteredActive   = q ? active.filter(c => c.name.toLowerCase().includes(q))   : active
  const filteredArchived = q ? archived.filter(c => c.name.toLowerCase().includes(q)) : archived

  function MergedIntoLink({ id }: { id: string | null }) {
    if (!id) return null
    const target = byId.get(id)
    if (!target) return null
    return (
      <Link
        href={`/settings/customers/${id}`}
        className="inline-flex items-center gap-1 text-xs text-stone-500 hover:text-amber-800"
        onClick={e => e.stopPropagation()}
      >
        <GitMerge size={12} /> #{target.code} {target.name}
      </Link>
    )
  }

  return (
    <>
      <div className="relative mb-3">
        <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-stone-400" />
        <input
          type="search"
          placeholder="Search customer…"
          value={query}
          onChange={e => setQuery(e.target.value)}
          className="w-full rounded-xl border border-stone-200 pl-9 pr-3 py-2.5 text-base bg-white text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-700"
        />
      </div>

      <div className="flex items-center justify-between gap-2 mb-3">
        <label className="text-sm text-stone-500 inline-flex items-center gap-2">
          <input
            type="checkbox"
            checked={showArchived}
            onChange={e => setShowArchived(e.target.checked)}
            className="accent-amber-700"
          />
          Show archived ({archived.length})
        </label>
        <button
          type="button"
          onClick={() => setAdding(true)}
          className="text-sm text-amber-800 font-medium inline-flex items-center gap-1 active:text-amber-900"
        >
          <Plus size={16} /> New customer
        </button>
      </div>

      {adding && (
        <div className="mb-3 bg-amber-50 border border-amber-100 rounded-2xl p-3 flex gap-2">
          <input
            type="text"
            value={newName}
            onChange={e => setNewName(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') createCustomer() }}
            placeholder="Customer name"
            autoFocus
            className="flex-1 rounded-lg border border-stone-200 px-2 py-1.5 text-sm bg-white text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-700"
          />
          <button
            type="button"
            onClick={createCustomer}
            disabled={creating || !newName.trim()}
            className="px-3 py-1.5 rounded-lg bg-amber-800 text-white text-sm font-semibold active:bg-amber-900 disabled:opacity-50"
          >
            {creating ? 'Adding…' : 'Add'}
          </button>
          <button
            type="button"
            onClick={() => { setAdding(false); setNewName('') }}
            className="px-3 py-1.5 rounded-lg border border-stone-200 text-stone-700 text-sm"
          >
            Cancel
          </button>
        </div>
      )}

      {filteredActive.length === 0 && (!showArchived || filteredArchived.length === 0) ? (
        <p className="text-center text-stone-400 py-8">No customers match.</p>
      ) : (
        <>
          {/* Mobile cards */}
          <ul className="md:hidden space-y-2">
            {filteredActive.map(c => <MobileRow key={c.id} c={c} />)}
            {showArchived && filteredArchived.map(c => (
              <MobileRow key={c.id} c={c} archived mergedIntoLink={<MergedIntoLink id={c.merged_into} />} />
            ))}
          </ul>

          {/* Desktop table */}
          <div className="hidden md:block overflow-x-auto bg-white rounded-2xl border border-stone-100 shadow-sm">
            <table className="w-full text-sm">
              <thead className="text-xs uppercase tracking-wider text-stone-500">
                <tr className="border-b border-stone-100">
                  <th className="text-left px-4 py-2.5 font-semibold w-16">Code</th>
                  <th className="text-left px-3 py-2.5 font-semibold">Name</th>
                  <th className="text-left px-3 py-2.5 font-semibold">Kind</th>
                  <th className="text-left px-3 py-2.5 font-semibold">Phone</th>
                  <th className="text-right px-4 py-2.5 font-semibold">Subscriptions</th>
                </tr>
              </thead>
              <tbody>
                {filteredActive.map(c => <DesktopRow key={c.id} c={c} />)}
                {showArchived && filteredArchived.map(c => (
                  <DesktopRow key={c.id} c={c} archived mergedIntoLink={<MergedIntoLink id={c.merged_into} />} />
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  )
}

function MobileRow({
  c, archived, mergedIntoLink,
}: {
  c: CustomerRow
  archived?: boolean
  mergedIntoLink?: React.ReactNode
}) {
  const subCount = c.customer_subscriptions?.[0]?.count ?? 0
  return (
    <li>
      <Link
        href={`/settings/customers/${c.id}`}
        className={`flex items-center gap-3 bg-white rounded-xl border border-stone-100 shadow-sm px-3 py-2.5 active:bg-stone-50 ${archived ? 'opacity-60' : ''}`}
      >
        <span className="text-stone-400 text-xs font-mono shrink-0">#{c.code}</span>
        <div className="flex-1 min-w-0">
          <p className="font-medium text-stone-800 truncate">{c.name}</p>
          {c.phone && <p className="text-stone-400 text-xs truncate">{c.phone}</p>}
          {archived && mergedIntoLink && <div className="mt-0.5">{mergedIntoLink}</div>}
        </div>
        {c.kind !== 'individual' && <KindChip kind={c.kind} />}
        {subCount > 0 && (
          <span className="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 font-medium">
            <Repeat size={12} /> {subCount}
          </span>
        )}
        <ChevronRight size={16} className="text-stone-300 shrink-0" />
      </Link>
    </li>
  )
}

function DesktopRow({
  c, archived, mergedIntoLink,
}: {
  c: CustomerRow
  archived?: boolean
  mergedIntoLink?: React.ReactNode
}) {
  const subCount = c.customer_subscriptions?.[0]?.count ?? 0
  return (
    <tr className={`border-b border-stone-50 last:border-0 hover:bg-stone-50 ${archived ? 'opacity-60' : ''}`}>
      <td className="px-4 py-2 text-stone-400 font-mono text-xs">#{c.code}</td>
      <td className="px-3 py-2 font-medium text-stone-800">
        <Link href={`/settings/customers/${c.id}`} className="hover:underline">{c.name}</Link>
        {archived && mergedIntoLink && <span className="ml-2">{mergedIntoLink}</span>}
      </td>
      <td className="px-3 py-2">
        {c.kind === 'individual' ? <span className="text-stone-300">—</span> : <KindChip kind={c.kind} />}
      </td>
      <td className="px-3 py-2 text-stone-500">{c.phone ?? '—'}</td>
      <td className="px-4 py-2 text-right">
        {subCount > 0
          ? <span className="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 font-medium">
              <Repeat size={11} /> {subCount}
            </span>
          : <span className="text-stone-300">—</span>}
      </td>
    </tr>
  )
}

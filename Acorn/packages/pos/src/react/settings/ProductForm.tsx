'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { PRICE_MAX } from '../../core/money'
import { api } from '../../core/client'
import type { CreateProductInput, UpdateProductInput } from '../../core/products/schema'

export type ProductFormProduct = {
  id: string; code: number; name: string
  section_id: string | null; menu_visible: boolean
  retail_price: number | null; unit_cost_usd: number | null
  archived_at: string | null
}
type Ref = { id: string; name: string }

const numOrUndef = (s: string) => {
  const t = s.trim()
  if (t === '') return undefined
  const n = Number(t)
  return Number.isFinite(n) ? n : undefined
}

/**
 * The module's product form: name, menu section, retail price, POS visibility and a flat
 * unit cost (what the default cost port reads). A host with a richer cost model (Mallool's
 * recipes and bill of materials) ships its own form and write path beside this one.
 */
export default function ProductForm({ mode, product, menuSections, listPath = '/products' }: {
  mode: 'create' | 'edit'
  product?: ProductFormProduct
  menuSections: Ref[]   // active sections, already in display order
  listPath?: string
}) {
  const router = useRouter()
  const [name, setName]               = useState(product?.name ?? '')
  const [sectionId, setSectionId]     = useState(product?.section_id ?? '')
  const [menuVisible, setMenuVisible] = useState(product?.menu_visible ?? true)
  const [retailPrice, setRetailPrice] = useState(product?.retail_price != null ? String(product.retail_price) : '')
  const [unitCost, setUnitCost]       = useState(product?.unit_cost_usd != null ? String(product.unit_cost_usd) : '')
  const [archived, setArchived]       = useState(product?.archived_at != null)
  const [error, setError]   = useState('')
  const [saving, setSaving] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)

  async function handleSave() {
    setError('')
    if (!name.trim()) { setError('Name is required.'); return }
    // One mispriced product poisons every tab it is added to (the price is copied onto the
    // line), and the sync refusal's remedy — re-add the line — reproduces the same value.
    if ((numOrUndef(retailPrice) ?? 0) > PRICE_MAX) {
      setError('Retail price is over $1,000,000 — if that was LBP, enter the USD price.'); return
    }
    setSaving(true)
    if (mode === 'create') {
      const input: CreateProductInput = {
        name: name.trim(), sectionId: sectionId || undefined, menuVisible,
        retailPrice: numOrUndef(retailPrice), unitCostUsd: numOrUndef(unitCost),
      }
      const res = await api.products.create(input)
      if (!res.ok) { setError(res.error); setSaving(false); return }
    } else {
      const patch: UpdateProductInput = {
        name:        name.trim(),
        sectionId:   sectionId || null,
        menuVisible,
        retailPrice: numOrUndef(retailPrice) ?? null,
        unitCostUsd: numOrUndef(unitCost) ?? null,
        archived_at: archived ? (product!.archived_at ?? new Date().toISOString()) : null,
      }
      const res = await api.products.update(product!.id, patch)
      if (!res.ok) { setError(res.error); setSaving(false); return }
    }
    router.push(listPath)
    router.refresh()
  }

  async function handleDelete() {
    if (!product) return
    setError(''); setSaving(true)
    const res = await api.products.delete(product.id)
    if (!res.ok) { setError(res.error); setSaving(false); setConfirmDelete(false); return }
    router.push(listPath)
    router.refresh()
  }

  const fieldCls = 'w-full rounded-lg border border-stone-200 px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-amber-700'
  const margin = numOrUndef(retailPrice) != null && numOrUndef(unitCost) != null
    ? numOrUndef(retailPrice)! - numOrUndef(unitCost)! : null

  return (
    <div className="space-y-4">
      {mode === 'edit' && product && <p className="text-sm text-stone-400">#{product.code}</p>}

      <label className="block">
        <span className="text-stone-500 text-xs">Name</span>
        <input value={name} onChange={e => setName(e.target.value)} className={fieldCls} placeholder="e.g. Chicken shawarma" />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className="block">
          <span className="text-stone-500 text-xs">Menu section</span>
          <select value={sectionId} onChange={e => setSectionId(e.target.value)} className={fieldCls}>
            <option value="">— none —</option>
            {menuSections.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
        <label className="block">
          <span className="text-stone-500 text-xs">Retail price (USD)</span>
          <input value={retailPrice} onChange={e => setRetailPrice(e.target.value)} inputMode="decimal" className={fieldCls} placeholder="0.00" />
        </label>
        <label className="block">
          <span className="text-stone-500 text-xs">Unit cost (USD, optional)</span>
          <input value={unitCost} onChange={e => setUnitCost(e.target.value)} inputMode="decimal" className={fieldCls} placeholder="0.00" />
          {margin != null && (
            <span className="mt-1 block text-xs text-stone-500">Margin: ${margin.toFixed(2)}</span>
          )}
        </label>
      </div>
      <label className="flex items-center gap-2 text-sm text-stone-700">
        <input type="checkbox" checked={menuVisible} onChange={e => setMenuVisible(e.target.checked)} className="rounded border-stone-300" />
        Show on POS menu
        {!menuVisible && <span className="text-stone-400 text-xs">— hidden from the counter</span>}
      </label>

      {mode === 'edit' && (
        <label className="flex items-center gap-2 text-sm text-stone-600">
          <input type="checkbox" checked={archived} onChange={e => setArchived(e.target.checked)} />
          Archived (hidden from the POS and pickers; history keeps it)
        </label>
      )}

      {error && <p className="text-sm text-red-600">{error}</p>}

      <div className="flex items-center justify-between pt-1">
        <button
          onClick={handleSave}
          disabled={saving}
          className="rounded-lg bg-amber-800 px-4 py-2 text-sm font-medium text-white disabled:bg-stone-300"
        >
          {saving ? 'Saving…' : mode === 'create' ? 'Create product' : 'Save changes'}
        </button>
        {mode === 'edit' && (
          confirmDelete ? (
            <span className="flex items-center gap-2 text-sm">
              <span className="text-stone-500">Delete?</span>
              <button onClick={handleDelete} disabled={saving} className="rounded-lg bg-red-600 px-3 py-1.5 text-white">Confirm</button>
              <button onClick={() => setConfirmDelete(false)} className="text-stone-500">Cancel</button>
            </span>
          ) : (
            <button onClick={() => setConfirmDelete(true)} className="text-sm text-red-600 hover:underline">Delete</button>
          )
        )}
      </div>
    </div>
  )
}

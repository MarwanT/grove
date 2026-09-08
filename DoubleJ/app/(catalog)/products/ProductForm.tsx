'use client'

import { useState } from 'react'
import { PRICE_MAX } from '@/lib/domain/money'
import { useRouter } from 'next/navigation'
import { Trash2 } from 'lucide-react'
import { api } from '@/lib/api/client'
import IngredientPicker from '@/components/IngredientPicker'
import ProductPicker from '@/components/ProductPicker'
import { useCreateIngredient } from '@/lib/hooks/useCreateIngredient'
import type { ProductCostClass } from '@/lib/types'
import type { ProductWithBom } from '@/lib/domain/products/types'
import type { CreateProductInput, UpdateProductInput, BomLineInput } from '@/lib/domain/products/schema'

type Ref = { id: string; name: string }
type BomRow = { tempId: string; kind: 'ingredient' | 'product'; refId: string; refName: string; amount: string }

const CLASS_LABEL: Record<ProductCostClass, string> = {
  produced:  'Produced (baked from a recipe)',
  assembled: 'Assembled (bill-of-materials)',
  resale:    'Resale (bought & resold)',
}

const numOrUndef = (s: string) => {
  const t = s.trim()
  if (t === '') return undefined
  const n = Number(t)
  return Number.isFinite(n) ? n : undefined
}

export default function ProductForm({
  mode, product, recipes, flourCompositions, ingredients, products, menuSections,
}: {
  mode: 'create' | 'edit'
  product?: ProductWithBom
  recipes: Ref[]
  flourCompositions: Ref[]
  ingredients: Ref[]
  products: Ref[]
  menuSections: Ref[]   // active sections, already in display order
}) {
  const router = useRouter()

  const [costClass] = useState<ProductCostClass>(product?.cost_class ?? 'produced')
  const [pickClass, setPickClass] = useState<ProductCostClass>(product?.cost_class ?? 'produced')
  const klass = mode === 'edit' ? costClass : pickClass

  const [name, setName]         = useState(product?.name ?? '')
  const [sectionId, setSectionId]   = useState(product?.section_id ?? '')
  const [menuVisible, setMenuVisible] = useState(product?.menu_visible ?? true)
  const [retailPrice, setRetailPrice] = useState(product?.retail_price != null ? String(product.retail_price) : '')
  const [recipeId, setRecipeId] = useState(product?.recipe_id ?? '')
  const [flourId, setFlourId]   = useState(product?.flour_composition_id ?? '')
  const [buyPrice, setBuyPrice] = useState(product?.buy_price_usd != null ? String(product.buy_price_usd) : '')
  const [labor, setLabor]       = useState(product?.labor_cost_usd != null ? String(product.labor_cost_usd) : '')
  const [archived, setArchived] = useState(product?.archived_at != null)

  const [bom, setBom] = useState<BomRow[]>(
    (product?.product_bom ?? []).map(b => ({
      tempId:  crypto.randomUUID(),
      kind:    b.component_kind,
      refId:   b.ingredient_id ?? b.component_product_id ?? '',
      refName: b.component_kind === 'ingredient'
        ? (ingredients.find(i => i.id === b.ingredient_id)?.name ?? '')
        : (products.find(p => p.id === b.component_product_id)?.name ?? ''),
      amount:  String(b.component_kind === 'ingredient' ? (b.grams ?? '') : (b.quantity ?? '')),
    })),
  )

  const [error, setError]   = useState('')
  const [saving, setSaving] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const createIngredient = useCreateIngredient(setError)

  // BOM editing (assembled) ---------------------------------------------------
  const addBomRow = (kind: 'ingredient' | 'product') =>
    setBom(prev => [...prev, { tempId: crypto.randomUUID(), kind, refId: '', refName: '', amount: '' }])
  const setBomRow = (tempId: string, patch: Partial<BomRow>) =>
    setBom(prev => prev.map(r => (r.tempId === tempId ? { ...r, ...patch } : r)))
  const removeBomRow = (tempId: string) => setBom(prev => prev.filter(r => r.tempId !== tempId))

  function bomLines(): BomLineInput[] | null {
    const lines: BomLineInput[] = []
    for (const r of bom) {
      const amt = Number(r.amount)
      if (!r.refId || r.amount.trim() === '' || !(amt > 0)) {
        setError('Every bill-of-materials line needs a component and a positive amount.')
        return null
      }
      lines.push(r.kind === 'ingredient'
        ? { kind: 'ingredient', ingredientId: r.refId, grams: amt }
        : { kind: 'product', componentProductId: r.refId, quantity: amt })
    }
    return lines
  }

  // Submit --------------------------------------------------------------------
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
      let input: CreateProductInput
      const base = { name: name.trim(), sectionId: sectionId || undefined, menuVisible, retailPrice: numOrUndef(retailPrice) }
      if (klass === 'produced') {
        input = { cost_class: 'produced', ...base, recipeId: recipeId || undefined, flourCompositionId: flourId || undefined, laborCostUsd: numOrUndef(labor) }
      } else if (klass === 'resale') {
        input = { cost_class: 'resale', ...base, buyPriceUsd: numOrUndef(buyPrice) }
      } else {
        const lines = bomLines()
        if (!lines) { setSaving(false); return }
        input = { cost_class: 'assembled', ...base, laborCostUsd: numOrUndef(labor), bom: lines }
      }
      const res = await api.products.create(input)
      if (!res.ok) { setError(res.error); setSaving(false); return }
    } else {
      const patch: UpdateProductInput = {
        name:        name.trim(),
        sectionId:   sectionId || null,
        menuVisible,
        retailPrice: numOrUndef(retailPrice) ?? null,
        archived_at: archived ? (product!.archived_at ?? new Date().toISOString()) : null,
      }
      if (klass === 'produced') {
        patch.recipeId = recipeId || null
        patch.flourCompositionId = flourId || null
        patch.laborCostUsd = numOrUndef(labor) ?? 0
      } else if (klass === 'resale') {
        patch.buyPriceUsd = numOrUndef(buyPrice) ?? null
      } else {
        const lines = bomLines()
        if (!lines) { setSaving(false); return }
        patch.bom = lines
        patch.laborCostUsd = numOrUndef(labor) ?? 0
      }
      const res = await api.products.update(product!.id, patch)
      if (!res.ok) { setError(res.error); setSaving(false); return }
    }
    router.push('/products')
    router.refresh()
  }

  async function handleDelete() {
    if (!product) return
    setError(''); setSaving(true)
    const res = await api.products.delete(product.id)
    if (!res.ok) { setError(res.error); setSaving(false); setConfirmDelete(false); return }
    router.push('/products')
    router.refresh()
  }

  const fieldCls = 'w-full rounded-lg border border-stone-200 px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-amber-700'

  return (
    <div className="space-y-4">
      {/* cost class */}
      {mode === 'create' ? (
        <div className="flex flex-wrap gap-2">
          {(['produced', 'assembled', 'resale'] as const).map(c => (
            <button
              key={c}
              type="button"
              onClick={() => setPickClass(c)}
              className={`rounded-lg border px-3 py-1.5 text-sm ${klass === c ? 'border-amber-700 bg-amber-50 text-amber-900' : 'border-stone-200 text-stone-600'}`}
            >
              {CLASS_LABEL[c]}
            </button>
          ))}
        </div>
      ) : (
        <p className="text-sm text-stone-500">
          Class: <span className="font-medium text-stone-800">{CLASS_LABEL[klass]}</span>
          {product && <span className="ml-2 text-stone-400">#{product.code}</span>}
        </p>
      )}

      {/* common header */}
      <label className="block">
        <span className="text-stone-500 text-xs">Name</span>
        <input value={name} onChange={e => setName(e.target.value)} className={fieldCls} placeholder="e.g. Olive loaf" />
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
      </div>
      <label className="flex items-center gap-2 text-sm text-stone-700">
        <input type="checkbox" checked={menuVisible} onChange={e => setMenuVisible(e.target.checked)} className="rounded border-stone-300" />
        Show on POS menu
        {!menuVisible && <span className="text-stone-400 text-xs">— building block, hidden from the counter</span>}
      </label>

      {/* produced */}
      {klass === 'produced' && (
        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="text-stone-500 text-xs">Recipe (cost basis)</span>
            <select value={recipeId} onChange={e => setRecipeId(e.target.value)} className={fieldCls}>
              <option value="">— none —</option>
              {recipes.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </label>
          <label className="block">
            <span className="text-stone-500 text-xs">Default flour composition</span>
            <select value={flourId} onChange={e => setFlourId(e.target.value)} className={fieldCls}>
              <option value="">— none —</option>
              {flourCompositions.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
            </select>
          </label>
          <label className="block">
            <span className="text-stone-500 text-xs">Rough labor / prep (USD)</span>
            <input value={labor} onChange={e => setLabor(e.target.value)} inputMode="decimal" className={fieldCls} placeholder="0.00" />
          </label>
        </div>
      )}

      {/* resale */}
      {klass === 'resale' && (
        <label className="block max-w-[50%]">
          <span className="text-stone-500 text-xs">Buy price (USD)</span>
          <input value={buyPrice} onChange={e => setBuyPrice(e.target.value)} inputMode="decimal" className={fieldCls} placeholder="0.00" />
          {numOrUndef(buyPrice) != null && numOrUndef(retailPrice) != null && (
            <span className="mt-1 block text-xs text-stone-500">
              Margin: ${(numOrUndef(retailPrice)! - numOrUndef(buyPrice)!).toFixed(2)}
            </span>
          )}
        </label>
      )}

      {/* assembled — BOM editor */}
      {klass === 'assembled' && (
        <div className="rounded-xl border border-stone-200 p-3">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-sm font-medium text-stone-700">Bill of materials</span>
            <label className="block w-40">
              <span className="text-stone-500 text-xs">Rough labor (USD)</span>
              <input value={labor} onChange={e => setLabor(e.target.value)} inputMode="decimal" className={fieldCls} placeholder="0.00" />
            </label>
          </div>
          <div className="space-y-2">
            {bom.map(r => (
              <div key={r.tempId} className="flex items-end gap-2">
                <div className="flex-1">
                  {r.kind === 'ingredient' ? (
                    <IngredientPicker
                      label="Ingredient"
                      value={r.refId || null}
                      valueLabel={r.refName}
                      ingredients={ingredients}
                      createIngredient={createIngredient}
                      onSelect={(id, nm) => setBomRow(r.tempId, { refId: id, refName: nm })}
                    />
                  ) : (
                    <ProductPicker
                      label="Sub-product"
                      value={r.refId || null}
                      valueLabel={r.refName}
                      products={products}
                      onSelect={(id, nm) => setBomRow(r.tempId, { refId: id, refName: nm })}
                    />
                  )}
                </div>
                <label className="block w-28">
                  <span className="text-stone-500 text-xs">{r.kind === 'ingredient' ? 'Grams' : 'Qty'}</span>
                  <input value={r.amount} onChange={e => setBomRow(r.tempId, { amount: e.target.value })} inputMode="decimal" className={fieldCls} />
                </label>
                <button type="button" onClick={() => removeBomRow(r.tempId)} className="mb-1 p-1.5 text-stone-400 hover:text-red-600">
                  <Trash2 size={16} />
                </button>
              </div>
            ))}
          </div>
          <div className="mt-2 flex gap-2">
            <button type="button" onClick={() => addBomRow('ingredient')} className="rounded-lg border border-stone-200 px-2 py-1 text-xs text-stone-600 hover:bg-stone-50">+ Ingredient</button>
            <button type="button" onClick={() => addBomRow('product')} className="rounded-lg border border-stone-200 px-2 py-1 text-xs text-stone-600 hover:bg-stone-50">+ Sub-product</button>
          </div>
        </div>
      )}

      {/* archive (edit only) */}
      {mode === 'edit' && (
        <label className="flex items-center gap-2 text-sm text-stone-600">
          <input type="checkbox" checked={archived} onChange={e => setArchived(e.target.checked)} />
          Archived (hidden from pickers)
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

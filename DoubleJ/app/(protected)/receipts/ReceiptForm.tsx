'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Plus, Trash2 } from 'lucide-react'
import { api } from '@/lib/api/client'
import { formatUSDFine, todayInBeirut } from '@/lib/utils'
import IngredientPicker from '@/components/IngredientPicker'
import StorePicker from '@/components/StorePicker'
import { useCreateIngredient } from '@/lib/hooks/useCreateIngredient'
import { useCreateStore } from '@/lib/hooks/useCreateStore'

type Ref      = { id: string; name: string }
type Mode     = 'usd' | 'lbp'
type LineKind = 'ingredient' | 'supply'

type Line = {
  tempId:           string
  kind:             LineKind
  ingredientId:     string
  ingredientLabel:  string
  description:      string
  brand:            string
  weightG:          string
  quantity:         number
  remaining:        number
  remainingTouched: boolean
  linePrice:        string
}

function blankLine(): Line {
  return {
    tempId:           crypto.randomUUID(),
    kind:             'ingredient',
    ingredientId:     '',
    ingredientLabel:  '',
    description:      '',
    brand:            '',
    weightG:          '',
    quantity:         1,
    remaining:        1,
    remainingTouched: false,
    linePrice:        '',
  }
}

export default function ReceiptForm({ stores, ingredients }: { stores: Ref[]; ingredients: Ref[] }) {
  const router = useRouter()
  const [storeId, setStoreId]         = useState('')
  const [storeLabel, setStoreLabel]   = useState('')
  const [purchasedAt, setPurchasedAt] = useState(todayInBeirut())
  const [mode, setMode]               = useState<Mode>('usd')
  const [rate, setRate]               = useState('')
  const [note, setNote]               = useState('')
  const [lines, setLines]             = useState<Line[]>([blankLine()])
  const [saving, setSaving]           = useState(false)
  const [error, setError]             = useState('')

  const createIngredient = useCreateIngredient(setError)
  const createStore      = useCreateStore(setError)

  function updateLine(tempId: string, patch: Partial<Line>) {
    setLines(arr => arr.map(l => {
      if (l.tempId !== tempId) return l
      const next = { ...l, ...patch }
      // Remaining auto-tracks quantity until the user types into it (ingredient
      // lines only — supply lines don't use remaining).
      if ('quantity' in patch && !next.remainingTouched) next.remaining = next.quantity
      return next
    }))
  }
  function addLine() { setLines(arr => [...arr, blankLine()]) }
  function removeLine(tempId: string) {
    setLines(arr => arr.length === 1 ? arr : arr.filter(l => l.tempId !== tempId))
  }

  const rateNum       = Number(rate)
  const currencyTotal = lines.reduce((sum, l) => sum + (Number(l.linePrice) || 0), 0)
  const usdTotal      = mode === 'usd'
    ? currencyTotal
    : rateNum > 0 ? currencyTotal / rateNum : null

  function validate(): object | string {
    if (!storeId) return 'Pick a store.'
    if (mode === 'lbp' && !(rateNum > 0)) return 'USD/LBP rate must be greater than 0.'
    const items: object[] = []
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i]
      const label = lines.length === 1 ? '' : `Item ${i + 1}: `
      const price = Number(l.linePrice)
      if (l.kind === 'supply') {
        if (!l.description.trim()) return `${label}Description is required.`
        if (l.quantity < 1)        return `${label}Quantity must be ≥ 1.`
        if (!(price > 0))          return `${label}Price must be greater than 0.`
        items.push({
          kind:        'supply',
          description: l.description.trim(),
          quantity:    l.quantity,
          linePrice:   price,
        })
      } else {
        if (!l.ingredientId)          return `${label}Pick an ingredient.`
        const w = Number(l.weightG)
        if (!(w > 0))                 return `${label}Weight (g) must be greater than 0.`
        if (l.quantity < 1)           return `${label}Quantity must be ≥ 1.`
        if (l.remaining > l.quantity) return `${label}Remaining cannot exceed quantity.`
        if (!(price > 0))             return `${label}Price must be greater than 0.`
        items.push({
          kind:         'ingredient',
          ingredientId: l.ingredientId,
          brand:        l.brand.trim() || undefined,
          weightG:      w,
          quantity:     l.quantity,
          remaining:    l.remaining,
          linePrice:    price,
        })
      }
    }
    const base = { storeId, purchasedAt, note: note.trim() || undefined, items }
    return mode === 'usd'
      ? { currency: 'usd', ...base }
      : { currency: 'lbp', rate: rateNum, ...base }
  }

  async function handleSave() {
    setError('')
    const v = validate()
    if (typeof v === 'string') { setError(v); return }
    setSaving(true)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const result = await api.receipts.create(v as any)
    if (!result.ok) { setError(result.error); setSaving(false); return }
    router.push('/receipts')
    router.refresh()
  }

  return (
    <div className="space-y-4">
      {/* ── Receipt header ── */}
      <div className="bg-white rounded-2xl border border-stone-100 shadow-sm p-3 space-y-3">
        <StorePicker
          value={storeId || null}
          valueLabel={storeLabel}
          stores={stores}
          createStore={createStore}
          onSelect={(id, name) => { setStoreId(id); setStoreLabel(name) }}
        />

        <div className="grid grid-cols-2 gap-3">
          <Field label="Date">
            <input
              type="date"
              value={purchasedAt}
              onChange={e => setPurchasedAt(e.target.value)}
              className={inputClass}
            />
          </Field>
          <Field label="Note (optional)">
            <input
              type="text"
              value={note}
              onChange={e => setNote(e.target.value)}
              placeholder="e.g. weekly run"
              className={inputClass}
            />
          </Field>
        </div>

        <div>
          <span className="block text-stone-500 text-xs mb-1">Currency (whole receipt)</span>
          <div className="flex gap-2">
            <Chip label="USD" active={mode === 'usd'} onClick={() => setMode('usd')} />
            <Chip label="LBP" active={mode === 'lbp'} onClick={() => setMode('lbp')} />
          </div>
        </div>

        {mode === 'lbp' && (
          <Field label="USD/LBP rate (applies to every line)">
            <input
              type="number"
              inputMode="decimal"
              step="any"
              min="0"
              value={rate}
              onChange={e => setRate(e.target.value)}
              className={inputClass}
            />
          </Field>
        )}
      </div>

      {/* ── Line items ── */}
      {lines.map((l, idx) => {
        const lineUsd =
          mode === 'lbp' && Number(l.linePrice) > 0 && rateNum > 0
            ? Number(l.linePrice) / rateNum
            : null
        return (
          <div key={l.tempId} className="bg-white rounded-2xl border border-stone-100 shadow-sm p-3 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex gap-2">
                <Chip label="Ingredient" active={l.kind === 'ingredient'} onClick={() => updateLine(l.tempId, { kind: 'ingredient' })} />
                <Chip label="Supply"     active={l.kind === 'supply'}     onClick={() => updateLine(l.tempId, { kind: 'supply' })} />
              </div>
              {lines.length > 1 && (
                <button
                  type="button"
                  onClick={() => removeLine(l.tempId)}
                  className="w-7 h-7 rounded-full text-red-600 active:bg-red-50 flex items-center justify-center shrink-0"
                  aria-label={`Remove item ${idx + 1}`}
                >
                  <Trash2 size={16} />
                </button>
              )}
            </div>

            {l.kind === 'ingredient' ? (
              <>
                <IngredientPicker
                  value={l.ingredientId || null}
                  valueLabel={l.ingredientLabel}
                  ingredients={ingredients}
                  createIngredient={createIngredient}
                  onSelect={(id, name) => updateLine(l.tempId, { ingredientId: id, ingredientLabel: name })}
                />

                <Field label="Brand (optional)">
                  <input
                    type="text"
                    value={l.brand}
                    onChange={e => updateLine(l.tempId, { brand: e.target.value })}
                    placeholder="e.g. Sunflower"
                    className={inputClass}
                  />
                </Field>

                <div className="grid grid-cols-3 gap-3">
                  <Field label="Weight (g)/unit">
                    <input
                      type="number"
                      inputMode="decimal"
                      step="0.01"
                      min="0"
                      value={l.weightG}
                      onChange={e => updateLine(l.tempId, { weightG: e.target.value })}
                      className={inputClass}
                    />
                  </Field>
                  <Field label="Quantity">
                    <input
                      type="number"
                      inputMode="numeric"
                      step="1"
                      min="1"
                      value={l.quantity === 0 ? '' : l.quantity}
                      onChange={e => {
                        const raw = e.target.value
                        const n = raw === '' ? 0 : Math.max(0, Math.floor(Number(raw)))
                        updateLine(l.tempId, { quantity: Number.isNaN(n) ? 0 : n })
                      }}
                      className={inputClass}
                    />
                  </Field>
                  <Field label="Remaining">
                    <input
                      type="number"
                      inputMode="numeric"
                      step="1"
                      min="0"
                      max={l.quantity || undefined}
                      value={l.remaining === 0 ? '' : l.remaining}
                      onChange={e => {
                        const raw = e.target.value
                        const n = raw === '' ? 0 : Math.max(0, Math.floor(Number(raw)))
                        updateLine(l.tempId, { remainingTouched: true, remaining: Number.isNaN(n) ? 0 : n })
                      }}
                      className={inputClass}
                    />
                  </Field>
                </div>
              </>
            ) : (
              <>
                <Field label="Description">
                  <input
                    type="text"
                    value={l.description}
                    onChange={e => updateLine(l.tempId, { description: e.target.value })}
                    placeholder="e.g. Baking tray"
                    className={inputClass}
                  />
                </Field>
                <Field label="Quantity">
                  <input
                    type="number"
                    inputMode="numeric"
                    step="1"
                    min="1"
                    value={l.quantity === 0 ? '' : l.quantity}
                    onChange={e => {
                      const raw = e.target.value
                      const n = raw === '' ? 0 : Math.max(0, Math.floor(Number(raw)))
                      updateLine(l.tempId, { quantity: Number.isNaN(n) ? 0 : n })
                    }}
                    className={inputClass}
                  />
                </Field>
              </>
            )}

            <Field label={`Line price (${mode.toUpperCase()}, incl. delivery/taxes)`}>
              <input
                type="number"
                inputMode="decimal"
                step={mode === 'usd' ? '0.001' : 'any'}
                min="0"
                value={l.linePrice}
                onChange={e => updateLine(l.tempId, { linePrice: e.target.value })}
                className={inputClass}
              />
            </Field>
            {lineUsd !== null && (
              <p className="text-stone-500 text-sm">
                = <span className="font-semibold text-stone-800 tabular-nums">{formatUSDFine(lineUsd)}</span>
              </p>
            )}
          </div>
        )
      })}

      <button
        type="button"
        onClick={addLine}
        className="w-full flex items-center justify-center gap-2 py-3 rounded-xl border border-dashed border-stone-300 text-stone-600 text-sm font-medium active:bg-stone-50"
      >
        <Plus size={16} /> Add another item
      </button>

      {/* ── Total ── */}
      <div className="flex items-center justify-between px-1">
        <span className="text-stone-500 text-sm">Receipt total</span>
        <span className="font-semibold text-stone-800 tabular-nums">
          {mode === 'usd'
            ? formatUSDFine(currencyTotal)
            : usdTotal !== null
              ? <>{formatUSDFine(usdTotal)} <span className="text-stone-400 font-normal">(from LBP)</span></>
              : <span className="text-stone-400 font-normal">Enter a rate</span>}
        </span>
      </div>

      {error && <p className="text-sm text-red-600 bg-red-50 rounded-lg px-3 py-2">{error}</p>}

      <button
        onClick={handleSave}
        disabled={saving}
        className="w-full rounded-xl bg-amber-800 text-white py-3 text-base font-semibold disabled:opacity-50 active:bg-amber-900"
      >
        {saving ? 'Saving…' : lines.length === 1 ? 'Save receipt' : `Save receipt (${lines.length} items)`}
      </button>
    </div>
  )
}

const inputClass =
  'block w-full rounded-lg border border-stone-200 px-2 py-1.5 text-sm bg-white text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-700'

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="block text-stone-500 text-xs mb-1">{label}</span>
      {children}
    </label>
  )
}

function Chip({ label, active, onClick }: { label: string; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`px-3 py-1.5 rounded-full text-sm font-medium border ${
        active
          ? 'bg-amber-800 text-white border-amber-800'
          : 'bg-white text-stone-600 border-stone-200'
      }`}
    >
      {label}
    </button>
  )
}

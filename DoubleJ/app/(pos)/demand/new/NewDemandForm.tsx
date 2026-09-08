'use client'

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Trash2 } from 'lucide-react'
import { api } from '@/lib/api/client'
import { foldDemandLines } from '@/lib/domain/orders/lines'
import { createDemandOrderSchema } from '@/lib/domain/orders/schema'
import { translateDemandIssue } from '@/lib/domain/orders/translateDemandIssue'
import CustomerPicker, { type CustomerRef } from '@/components/CustomerPicker'
import ProductPicker from '@/components/ProductPicker'

type CustomerRow = { id: string; name: string; kind: string; address: string | null; code: number }
type ProductRow  = { id: string; name: string; retail_price: number | null }
type Line = { tempId: string; productId: string; productName: string; qty: string; price: string }

const newLine = (): Line => ({ tempId: crypto.randomUUID(), productId: '', productName: '', qty: '', price: '' })
const fieldCls = 'w-full rounded-lg border border-stone-200 px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-amber-700'

export default function NewDemandForm({
  customers, products,
}: {
  customers: CustomerRow[]
  products:  ProductRow[]
}) {
  const router = useRouter()
  const priceById = useMemo(() => new Map(products.map(p => [p.id, p.retail_price])), [products])
  const addressById = useMemo(() => new Map(customers.map(c => [c.id, c.address])), [customers])
  const productRefs = useMemo(() => products.map(p => ({ id: p.id, name: p.name })), [products])

  const [customerId, setCustomerId]   = useState<string | null>(null)
  const [customerName, setCustomerName] = useState('')
  const [neededBy, setNeededBy]        = useState('')
  const [address, setAddress]          = useState('')
  const [addressTouched, setAddressTouched] = useState(false)
  const [note, setNote]                = useState('')
  const [lines, setLines]              = useState<Line[]>([newLine()])
  const [error, setError]              = useState('')
  const [saving, setSaving]            = useState(false)

  const setLine = (tempId: string, patch: Partial<Line>) =>
    setLines(prev => prev.map(l => (l.tempId === tempId ? { ...l, ...patch } : l)))

  function pickCustomer(id: string, name: string) {
    setCustomerId(id); setCustomerName(name)
    if (!addressTouched) setAddress(addressById.get(id) ?? '')
  }
  function pickProduct(tempId: string, id: string, name: string) {
    const price = priceById.get(id)
    setLine(tempId, { productId: id, productName: name, price: price != null ? String(price) : '' })
  }

  async function createCustomer(name: string): Promise<CustomerRef | null> {
    const res = await api.customers.create({ name })
    if (!res.ok) { setError(res.error); return null }
    return { id: res.data.customer.id, name: res.data.customer.name }
  }

  async function handleSave() {
    setError('')
    if (!customerId) { setError('Pick a customer.'); return }
    const raw: { productId: string; qty: number; unitPrice?: number | null }[] = []
    for (const l of lines) {
      if (!l.productId && l.qty.trim() === '') continue
      const qty = Number(l.qty)
      if (!l.productId || !(qty > 0)) { setError('Every line needs a product and a quantity above zero.'); return }
      const price = l.price.trim() === '' ? null : Number(l.price)
      if (price != null && !(price >= 0)) { setError('Price must be zero or more.'); return }
      raw.push({ productId: l.productId, qty, unitPrice: price })
    }
    // Repeated products fold into one line (summed qty) — order_items is one row per product.
    const items = foldDemandLines(raw)
    if (items.length === 0) { setError('Add at least one product.'); return }

    // The §1 dry-run: the REAL schema over the exact payload — a fractional qty or an
    // over-cap note is refused here with a named sentence instead of round-tripping
    // into raw zod path text.
    const body = {
      customerId,
      neededBy:        neededBy || undefined,
      deliveryAddress: address.trim() || undefined,
      note:            note.trim() || undefined,
      items,
    }
    const parsed = createDemandOrderSchema.safeParse(body)
    if (!parsed.success) {
      const names = items.map(it => productRefs.find(p => p.id === it.productId)?.name ?? '')
      setError(translateDemandIssue(parsed.error.issues[0], names))
      return
    }

    setSaving(true)
    const res = await api.demand.create(body)
    if (!res.ok) { setError(res.error); setSaving(false); return }
    router.push(`/demand/${res.data.orderId}`)
    router.refresh()
  }

  return (
    <div className="space-y-4">
      <CustomerPicker
        value={customerId}
        valueLabel={customerName}
        customers={customers as CustomerRef[]}
        createCustomer={createCustomer}
        onSelect={pickCustomer}
      />

      <div className="grid grid-cols-2 gap-3">
        <label className="block">
          <span className="text-stone-500 text-xs">Needed by (optional)</span>
          <input type="date" value={neededBy} onChange={e => setNeededBy(e.target.value)} className={fieldCls} />
        </label>
        <label className="block">
          <span className="text-stone-500 text-xs">Delivery address (optional)</span>
          <input value={address} onChange={e => { setAddress(e.target.value); setAddressTouched(true) }} className={fieldCls} placeholder="Default from customer" />
        </label>
      </div>

      <div className="rounded-xl border border-stone-200 p-3">
        <span className="text-sm font-medium text-stone-700">What do they want?</span>
        <div className="mt-2 space-y-2">
          {lines.map(l => (
            <div key={l.tempId} className="flex items-end gap-2">
              <div className="flex-1">
                <ProductPicker
                  label="Product"
                  value={l.productId || null}
                  valueLabel={l.productName}
                  products={productRefs}
                  onSelect={(id, nm) => pickProduct(l.tempId, id, nm)}
                />
              </div>
              <label className="block w-16">
                <span className="text-stone-500 text-xs">Qty</span>
                <input value={l.qty} onChange={e => setLine(l.tempId, { qty: e.target.value })} inputMode="numeric" className={fieldCls} />
              </label>
              <label className="block w-20">
                <span className="text-stone-500 text-xs">Price</span>
                <input value={l.price} onChange={e => setLine(l.tempId, { price: e.target.value })} inputMode="decimal" className={fieldCls} />
              </label>
              <button type="button" onClick={() => setLines(prev => prev.filter(x => x.tempId !== l.tempId))} className="mb-1 p-1.5 text-stone-400 hover:text-red-600">
                <Trash2 size={16} />
              </button>
            </div>
          ))}
        </div>
        <button type="button" onClick={() => setLines(prev => [...prev, newLine()])} className="mt-2 rounded-lg border border-stone-200 px-2 py-1 text-xs text-stone-600 hover:bg-stone-50">
          + Add product
        </button>
      </div>

      <label className="block">
        <span className="text-stone-500 text-xs">Note (optional)</span>
        <input value={note} onChange={e => setNote(e.target.value)} className={fieldCls} placeholder="e.g. leave with doorman" />
      </label>

      {error && <p className="text-sm text-red-600">{error}</p>}

      <button onClick={handleSave} disabled={saving} className="rounded-lg bg-amber-800 px-4 py-2 text-sm font-medium text-white disabled:bg-stone-300">
        {saving ? 'Saving…' : 'Create order'}
      </button>
    </div>
  )
}

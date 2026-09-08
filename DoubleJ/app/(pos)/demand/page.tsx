import Link from 'next/link'
import { Plus, Repeat } from 'lucide-react'
import { createAdminClient } from '@/lib/supabase-admin'
import { listDemandOrders } from '@/lib/domain/orders/service'
import { orderDisplayStatus, isResolved, type OrderDisplayStatus } from '@/lib/domain/orders/status'

type ItemRow = {
  id: string; qty: number; fulfilled_qty: number; missing_qty: number
  unit_price_usd: number | null; product: { name: string } | null
}
type Row = {
  id: string; order_number: number; needed_by: string | null
  delivered_at: string | null; cancelled_at: string | null
  customer: { name: string } | null
  order_items: ItemRow[]
}

const fmtDate = (d: string | null) =>
  d ? new Date(d + (d.length === 10 ? 'T00:00:00' : '')).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) : null

const lifecycleOf = (o: Row) => ({
  deliveredAt: o.delivered_at, cancelledAt: o.cancelled_at,
  lines: o.order_items.map(i => ({ qty: Number(i.qty), fulfilledQty: Number(i.fulfilled_qty), missingQty: Number(i.missing_qty) })),
})

const BADGE: Record<OrderDisplayStatus, { label: string; cls: string }> = {
  cancelled:   { label: 'Cancelled',   cls: 'bg-red-50 text-red-600' },
  delivered:   { label: 'Delivered',   cls: 'bg-emerald-50 text-emerald-700' },
  unfulfilled: { label: 'Unfulfilled', cls: 'bg-orange-50 text-orange-700' },
  open:        { label: 'Open',        cls: 'bg-amber-50 text-amber-800' },
}
const stateOf = (o: Row) => BADGE[orderDisplayStatus(lifecycleOf(o))]
const itemSummary = (o: Row) =>
  o.order_items.map(i => `${Number(i.qty)}× ${i.product?.name ?? '—'}`).join(', ')
const orderTotal = (o: Row) =>
  o.order_items.reduce((s, i) => s + Number(i.qty) * Number(i.unit_price_usd ?? 0), 0)

function Section({ title, rows }: { title: string; rows: Row[] }) {
  return (
    <>
      <p className="text-stone-400 text-xs uppercase tracking-wide mt-5 mb-2">{title}</p>
      <ul className="space-y-2">
        {rows.map(o => {
          const badge = stateOf(o)
          const due = fmtDate(o.needed_by)
          return (
            <li key={o.id}>
              <Link href={`/demand/${o.id}`} className="flex items-center gap-3 bg-white rounded-2xl border border-stone-100 shadow-sm px-4 py-3 active:bg-stone-50">
                <div className="flex-1 min-w-0">
                  <p className="font-medium text-stone-800 truncate">
                    {o.customer?.name ?? 'Unknown'} <span className="text-stone-400 font-normal">#{o.order_number}</span>
                  </p>
                  <p className="text-stone-500 text-xs truncate">
                    {itemSummary(o)}{due ? ` · due ${due}` : ''}
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <span className={`block rounded-full px-2 py-0.5 text-xs font-medium ${badge.cls}`}>{badge.label}</span>
                  {orderTotal(o) > 0 && <span className="block text-xs text-stone-400 mt-1 tabular-nums">${orderTotal(o).toFixed(2)}</span>}
                </div>
              </Link>
            </li>
          )
        })}
      </ul>
    </>
  )
}

export default async function DemandPage() {
  const supabase = createAdminClient()
  const orders = (await listDemandOrders(supabase)) as Row[]
  const open = orders.filter(o => !isResolved(lifecycleOf(o)))
  const closed = orders.filter(o => isResolved(lifecycleOf(o)))

  return (
    <div className="max-w-2xl mx-auto px-4 pt-6 pb-8">
      <div className="flex items-center justify-between mb-1">
        <h1 className="text-xl font-semibold">Orders</h1>
        <div className="flex items-center gap-2">
          <Link href="/demand/subscriptions" className="inline-flex items-center gap-1 text-stone-500 text-sm px-2 py-1.5">
            <Repeat size={16} /> Subscriptions
          </Link>
          <Link href="/demand/new" className="inline-flex items-center gap-1 rounded-lg bg-amber-800 px-3 py-1.5 text-sm font-medium text-white">
            <Plus size={16} /> New order
          </Link>
        </div>
      </div>
      <p className="text-stone-500 text-sm mb-2">
        Register what customers want. Open orders drive the <Link href="/production" className="text-amber-800 hover:underline">what-to-bake</Link> board.
      </p>

      {orders.length === 0 ? (
        <p className="text-stone-400 text-sm mt-4">No orders yet. Tap <strong>New order</strong> or pull from <strong>Subscriptions</strong>.</p>
      ) : (
        <>
          {open.length > 0 && <Section title="Open" rows={open} />}
          {closed.length > 0 && <Section title="Closed" rows={closed} />}
        </>
      )}
    </div>
  )
}

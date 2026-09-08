import SignOutBar from '@/components/SignOutBar'
import Link from 'next/link'
import { Flame, ClipboardList, Plus, ArrowRight } from 'lucide-react'
import { createAdminClient } from '@/lib/supabase-admin'
import { todayInBeirut, beirutDayStartIso, formatLongDate, formatDate, formatUSD } from '@/lib/utils'
import { reconcileDemand } from '@/lib/domain/production/reconcile'
import { listDemandOrders } from '@/lib/domain/orders/service'
import { salesRevenueAndCogs } from '@/lib/domain/ledger/service'
import { isResolved } from '@/lib/domain/orders/status'
import { currentRole } from '@/lib/auth/guard'

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Today's [from, to) as ISO — `from` anchored to the true start of the Beirut day
 *  (DST-aware) so the window never inverts to $0 in the first hours after midnight. */
function todayRange(): { from: string; to: string } {
  return { from: beirutDayStartIso(), to: new Date().toISOString() }
}

export default async function OverviewPage() {
  const supabase = createAdminClient()
  const today = todayInBeirut()
  const { from, to } = todayRange()

  const [recon, orders, sales, role] = await Promise.all([
    reconcileDemand(supabase),
    listDemandOrders(supabase) as Promise<any[]>,
    salesRevenueAndCogs(supabase, from, to),
    currentRole(),
  ])
  // A cashier sees what they took, not what it cost or earned — COGS and margin are
  // the cost model in disguise. See docs/rbac-2026-08-10.md.
  const showCost = role === 'owner'

  const toBake = recon.filter(l => l.toBake > 0)
  const prefill = toBake.map(l => `${l.productId}:${l.toBake}`).join(',')

  const openOrders = orders.filter(o => !isResolved({
    deliveredAt: o.delivered_at, cancelledAt: o.cancelled_at,
    lines: (o.order_items ?? []).map((i: any) => ({
      qty: Number(i.qty), fulfilledQty: Number(i.fulfilled_qty), missingQty: Number(i.missing_qty ?? 0),
    })),
  }))
  const openItems = (o: any) => (o.order_items ?? []).map((i: any) => `${Number(i.qty)}× ${i.product?.name ?? '—'}`).join(', ')

  return (
    <div className="max-w-lg mx-auto px-4 pt-6 pb-8">
      <h1 className="text-xl font-semibold">Overview</h1>
      <p className="text-stone-500 text-sm mb-5">{formatLongDate(today)}</p>

      {/* Today's sales */}
      <section className="mb-6">
        <SectionHeader title="Today's sales" />
        <div className={`grid gap-2 sm:gap-3 ${showCost ? 'grid-cols-3' : 'grid-cols-1'}`}>
          <Kpi label="Revenue" amount={sales.revenue} />
          {showCost && <Kpi label="COGS" amount={sales.cogs} />}
          {showCost && (
            <Kpi label="Margin" amount={sales.margin} tone={sales.margin >= 0 ? 'positive' : 'negative'} />
          )}
        </div>
        <p className="text-stone-400 text-xs mt-2">
          {sales.saleCount} {sales.saleCount === 1 ? 'sale' : 'sales'} · {sales.itemCount} item{sales.itemCount === 1 ? '' : 's'} today.
          {showCost && <Link href="/stats" className="text-amber-800 hover:underline ml-1">All stats →</Link>}
          <Link href="/day-close" className="text-amber-800 hover:underline ml-2">Close the day →</Link>
        </p>
      </section>

      {/* To bake — reconciled from open orders */}
      <section className="mb-6">
        <div className="flex items-center justify-between mb-2">
          <SectionHeader title="To bake" icon={Flame} inline />
          {toBake.length > 0 && (
            <Link href={`/production/new?prefill=${encodeURIComponent(prefill)}`}
              className="inline-flex items-center gap-1 rounded-lg bg-amber-800 px-3 py-1.5 text-xs font-medium text-white">
              <Plus size={14} /> Plan bake
            </Link>
          )}
        </div>
        {toBake.length === 0 ? (
          <p className="text-stone-400 text-sm">Open orders are covered by stock + production.</p>
        ) : (
          <ul className="space-y-1.5">
            {toBake.map(l => (
              <li key={l.productId} className="flex items-center justify-between bg-white rounded-xl border border-stone-100 shadow-sm px-4 py-2.5">
                <span className="font-medium text-stone-800">{l.name}</span>
                <span className="text-amber-800 font-semibold tabular-nums">{l.toBake}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Open orders */}
      <section>
        <div className="flex items-center justify-between mb-2">
          <SectionHeader title={`Open orders (${openOrders.length})`} icon={ClipboardList} inline />
          <Link href="/demand" className="text-stone-500 text-xs inline-flex items-center gap-1">All <ArrowRight size={13} /></Link>
        </div>
        {openOrders.length === 0 ? (
          <p className="text-stone-400 text-sm">No open orders.</p>
        ) : (
          <ul className="space-y-2">
            {openOrders.slice(0, 8).map((o: any) => (
              <li key={o.id}>
                <Link href={`/demand/${o.id}`} className="flex items-center gap-3 bg-white rounded-2xl border border-stone-100 shadow-sm px-4 py-3 active:bg-stone-50">
                  <div className="flex-1 min-w-0">
                    <p className="font-medium text-stone-800 truncate">{o.customer?.name ?? 'Unknown'} <span className="text-stone-400 font-normal">#{o.order_number}</span></p>
                    <p className="text-stone-500 text-xs truncate">{openItems(o)}{o.needed_by ? ` · due ${formatDate(o.needed_by)}` : ''}</p>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <SignOutBar />
    </div>
  )
}

function SectionHeader({ title, icon: Icon, inline }: { title: string; icon?: typeof Flame; inline?: boolean }) {
  return (
    <div className={`flex items-center gap-2 ${inline ? '' : 'mb-2'}`}>
      {Icon && <Icon size={14} className="text-amber-700" />}
      <h2 className="text-xs uppercase tracking-wider font-semibold text-stone-500">{title}</h2>
    </div>
  )
}

function Kpi({ label, amount, tone }: { label: string; amount: number; tone?: 'positive' | 'negative' }) {
  const cls = tone === 'negative' ? 'text-red-700' : tone === 'positive' ? 'text-green-700' : 'text-stone-800'
  return (
    <div className="bg-white rounded-2xl border border-stone-100 shadow-sm p-3">
      <p className="text-xs text-stone-500 mb-1">{label}</p>
      <p className={`text-base sm:text-lg font-semibold tabular-nums ${cls}`}>{formatUSD(amount)}</p>
    </div>
  )
}

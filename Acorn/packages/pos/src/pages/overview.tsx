import Link from 'next/link'
import { ArrowRight } from 'lucide-react'
import { createAdminClient, getAcornPos, currentRole, SignOutBar } from '../server'
import { listPosSales, getDayClose, currentBusinessDate } from '../core/ledger'
import { formatUSD } from '../core/money'

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * A light landing page for hosts that want one: the open business day's takings, the
 * open tables, and whether the day has been closed. Every read is resilient — this
 * page must never be the thing that breaks. Hosts whose home is the POS itself
 * (DoubleJ) can leave it unlinked; it is mounted either way.
 */
export default async function OverviewPage() {
  const { calendar, brand } = getAcornPos()
  const supabase = createAdminClient()
  const businessDate = await currentBusinessDate(supabase).catch(() => calendar.today())

  const [sales, close, openTabs, role] = await Promise.all([
    listPosSales(supabase, undefined, 2000, businessDate).catch(() => []),
    getDayClose(supabase, businessDate).catch(() => null),
    (supabase as any).from('tabs').select('id', { count: 'exact', head: true }).eq('status', 'open')
      .then((r: { count: number | null }) => r.count ?? 0).catch(() => 0) as Promise<number>,
    currentRole(),
  ])
  const revenue = sales.reduce((s, r) => s + r.totalUsd, 0)
  const tips    = sales.reduce((s, r) => s + r.tipUsd, 0)
  const items   = sales.reduce((s, r) => s + r.lines.reduce((t, l) => t + l.qty, 0), 0)
  const stillOpen = businessDate !== calendar.today()

  return (
    <div className="max-w-lg mx-auto px-4 pt-6 pb-8">
      <h1 className="text-xl font-semibold">{brand.name}</h1>
      <p className="text-stone-500 text-sm mb-5">
        {calendar.formatLongDate(businessDate)}
        {stillOpen && <span className="ml-2 text-amber-800">· day still open</span>}
      </p>

      <section className="mb-6">
        <h2 className="text-xs uppercase tracking-wider font-semibold text-stone-500 mb-2">Today&apos;s takings</h2>
        <div className="grid grid-cols-2 gap-2 sm:gap-3">
          <Kpi label="Revenue" amount={revenue} />
          <Kpi label="Tips" amount={tips} />
        </div>
        <p className="text-stone-400 text-xs mt-2">
          {sales.length} {sales.length === 1 ? 'sale' : 'sales'} · {items} item{items === 1 ? '' : 's'} · {openTabs} open {openTabs === 1 ? 'table' : 'tables'}.
          {role === 'owner' && <Link href="/stats" className="text-amber-800 hover:underline ml-1">All stats →</Link>}
        </p>
      </section>

      <section className="mb-6">
        <h2 className="text-xs uppercase tracking-wider font-semibold text-stone-500 mb-2">Day close</h2>
        {close ? (
          <p className="text-sm text-stone-700">
            Closed {calendar.formatSaleTime(close.closedAt)}
            {close.staleAt && <span className="text-amber-800"> · a sale changed after the count</span>}
            {close.reviewedAt && <span className="text-stone-400"> · reviewed</span>}
          </p>
        ) : (
          <p className="text-sm text-stone-500">Not closed yet.</p>
        )}
        <Link href="/day-close" className="inline-flex items-center gap-1 text-amber-800 text-sm mt-1 hover:underline">
          {close ? 'Re-count' : 'Close the day'} <ArrowRight size={13} />
        </Link>
      </section>

      <Link href="/pos" className="flex items-center justify-between bg-white rounded-2xl border border-stone-100 shadow-sm px-4 py-3 active:bg-stone-50">
        <span className="font-medium text-stone-800">Open the POS</span>
        <ArrowRight size={16} className="text-stone-300" />
      </Link>

      <SignOutBar />
    </div>
  )
}

function Kpi({ label, amount }: { label: string; amount: number }) {
  return (
    <div className="bg-white rounded-2xl border border-stone-100 shadow-sm p-3">
      <p className="text-xs text-stone-500 mb-1">{label}</p>
      <p className="text-base sm:text-lg font-semibold tabular-nums text-stone-800">{formatUSD(amount)}</p>
    </div>
  )
}

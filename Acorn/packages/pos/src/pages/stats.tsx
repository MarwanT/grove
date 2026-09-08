import Link from 'next/link'
import { createAdminClient } from '../server'
import { formatUSD } from '../core/money'
import { todayInBeirut, beirutDayStartIso } from '../core/calendar'
import { salesRevenueAndCogs, topProductsByRevenue } from '../core/ledger'
import { requireOwner } from '../server'

type Period = '7d' | '30d' | 'month' | 'all'
const PERIODS: { value: Period; label: string }[] = [
  { value: '7d',    label: '7 days' },
  { value: '30d',   label: '30 days' },
  { value: 'month', label: 'This month' },
  { value: 'all',   label: 'All time' },
]
const VALID: Set<Period> = new Set(['7d', '30d', 'month', 'all'])

/** The [from, to) ISO range for the requested period. `to` is now. */
function periodRange(period: Period): { from: string; to: string; label: string } {
  const now = new Date()
  const to = now.toISOString()
  let from: Date
  let label: string
  if (period === '7d') {
    from = new Date(now); from.setDate(from.getDate() - 7)
    label = 'Last 7 days'
  } else if (period === 'month') {
    // Beirut's calendar month, anchored to the true Beirut day-start (DST-aware) so
    // the window doesn't start hours late (or invert) on the 1st.
    const [yyyy, mm] = todayInBeirut().split('-')
    from = new Date(beirutDayStartIso(`${yyyy}-${mm}-01`))
    label = new Date(`${yyyy}-${mm}-15T12:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })
  } else if (period === 'all') {
    from = new Date('2000-01-01')
    label = 'All time'
  } else {
    from = new Date(now); from.setDate(from.getDate() - 30)
    label = 'Last 30 days'
  }
  return { from: from.toISOString(), to, label }
}

export default async function StatsPage({
  searchParams,
}: {
  searchParams: Promise<{ period?: string }>
}) {
  await requireOwner()
  const sp = await searchParams
  const period: Period = VALID.has((sp.period ?? '30d') as Period) ? (sp.period as Period) : '30d'
  const { from, to, label } = periodRange(period)

  const supabase = createAdminClient()
  const [sales, topProducts] = await Promise.all([
    salesRevenueAndCogs(supabase, from, to),
    topProductsByRevenue(supabase, from, to, 10),
  ])

  return (
    <div className="max-w-3xl mx-auto px-4 pt-6 pb-8">
      <h1 className="text-xl font-semibold">Stats</h1>
      <p className="text-stone-500 text-sm mb-4">{label} · POS sales</p>

      {/* Period selector */}
      <div className="flex gap-2 overflow-x-auto pb-2 mb-5 -mx-4 px-4">
        {PERIODS.map(p => (
          <Link
            key={p.value}
            href={`/stats?period=${p.value}`}
            className={`shrink-0 px-3 py-1.5 rounded-full text-sm font-medium border ${
              period === p.value ? 'bg-amber-800 text-white border-amber-800' : 'bg-white text-stone-600 border-stone-200'
            }`}
          >
            {p.label}
          </Link>
        ))}
      </div>

      {/* Revenue / COGS / Margin */}
      <div className="grid grid-cols-3 gap-2 sm:gap-3 mb-2">
        <KpiCard label="Revenue" amount={sales.revenue} />
        <KpiCard label="COGS"    amount={sales.cogs} />
        <KpiCard label="Margin"  amount={sales.margin} tone={sales.margin >= 0 ? 'positive' : 'negative'} />
      </div>
      <p className="text-stone-400 text-xs mb-6">
        {sales.saleCount} {sales.saleCount === 1 ? 'sale' : 'sales'} · {sales.itemCount} item{sales.itemCount === 1 ? '' : 's'} rung up.
        Revenue and COGS come from the ledger (sale totals) + frozen per-line cost snapshots.
      </p>

      {/* Top sellers */}
      <section className="mb-6">
        <h2 className="text-xs uppercase tracking-wider text-stone-500 font-semibold mb-2">Top sellers by revenue</h2>
        {topProducts.length === 0 ? (
          <p className="text-stone-400 text-sm py-4 text-center bg-white rounded-2xl border border-stone-100 shadow-sm">
            No sales in this period.
          </p>
        ) : (
          <div className="bg-white rounded-2xl border border-stone-100 shadow-sm overflow-hidden">
            <table className="w-full text-sm">
              <thead className="text-xs uppercase tracking-wider text-stone-500">
                <tr className="border-b border-stone-100">
                  <th className="text-left px-4 py-2.5 font-semibold">Product</th>
                  <th className="text-right px-3 py-2.5 font-semibold">Sold</th>
                  <th className="text-right px-4 py-2.5 font-semibold">Revenue</th>
                </tr>
              </thead>
              <tbody>
                {topProducts.map(p => (
                  <tr key={p.productId ?? 'custom'} className="border-b border-stone-50 last:border-0">
                    <td className="px-4 py-2 font-medium text-stone-800">{p.name}</td>
                    <td className="px-3 py-2 text-right text-stone-500 tabular-nums">{p.qty}</td>
                    <td className="px-4 py-2 text-right font-semibold text-stone-800 tabular-nums">{formatUSD(p.revenue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <p className="text-stone-400 text-xs">
        Counter sales only. Expense + payroll reporting arrives with the finance ledger (Phase B).
      </p>
    </div>
  )
}

function KpiCard({ label, amount, tone }: { label: string; amount: number; tone?: 'positive' | 'negative' }) {
  const cls = tone === 'negative' ? 'text-red-700' : tone === 'positive' ? 'text-green-700' : 'text-stone-800'
  return (
    <div className="bg-white rounded-2xl border border-stone-100 shadow-sm p-3">
      <p className="text-xs text-stone-500 mb-1">{label}</p>
      <p className={`text-base sm:text-lg font-semibold tabular-nums ${cls}`}>{formatUSD(amount)}</p>
    </div>
  )
}

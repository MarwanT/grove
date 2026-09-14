import Link from 'next/link'
import { ChevronLeft } from 'lucide-react'
import { createAdminClient, getAcornPos, currentRole } from '../server'
import { listPosSales, type PosSaleRow } from '../core/ledger'
import { formatUSD } from '../core/money'
import { SaleDateEditor } from '../react'

const cutoffIso = (days: number) => new Date(Date.now() - days * 24 * 3600 * 1000).toISOString()
const itemSummary = (s: PosSaleRow) => s.lines.map(l => `${Number(l.qty)}× ${l.name}`).join(', ')
const paidOf = (s: PosSaleRow) => s.totalUsd + s.tipUsd

export default async function PosHistoryPage() {
  const { calendar } = getAcornPos()
  const supabase = createAdminClient()
  // Window from the Monday of ~4 weeks ago so every week shown is complete — on the basis
  // the list is grouped on. The fetch bounds occurred_at, but under explicit business days a
  // sale rung at 00:30 belongs to the day before, so fetch one day wider and keep only the
  // sales whose business date falls inside the window; otherwise the earliest week could
  // show a stub of a single after-midnight sale filed on the Sunday before it.
  const firstMonday = calendar.weekStartDay(cutoffIso(28))
  const since = new Date(Date.parse(calendar.dayStartIso(firstMonday)) - 24 * 3600 * 1000).toISOString()
  const sales = (await listPosSales(supabase, since)).filter(s => s.businessDate >= firstMonday)
  // Sale-date edits are owner-only (the route refuses a cashier); don't show a link that refuses.
  const canEditDate = (await currentRole()) === 'owner'

  // A split-payment sale keeps its tab_id while the tab is still open (more to pay). Such a row
  // must NOT link to /pos/tables/[id] — that shows the live editor, not this payment's bill. Only
  // a closed tab (a finished bill) is linkable.
  const { data: openRows } = await supabase.from('tabs').select('id').eq('status', 'open')
  const openTabIds = new Set(((openRows ?? []) as { id: string }[]).map(r => r.id))

  // Two-level grouping: week (Mon–Sun) → business day (the day the drawer counted it on,
  // which under explicit business days is not always the calendar date). The query is
  // occurred_at-desc, so Map insertion order gives newest week first, newest day within.
  const weeks = new Map<string, Map<string, PosSaleRow[]>>()
  for (const s of sales) {
    const dk = s.businessDate
    const wk = calendar.weekStartDay(calendar.middayUtcIso(dk))
    if (!weeks.has(wk)) weeks.set(wk, new Map())
    const days = weeks.get(wk)!
    if (!days.has(dk)) days.set(dk, [])
    days.get(dk)!.push(s)
  }

  return (
    <div className="max-w-2xl mx-auto px-4 pt-6 pb-8">
      <Link href="/pos" className="inline-flex items-center gap-1 text-stone-500 text-sm mb-3">
        <ChevronLeft size={16} /> POS
      </Link>
      <h1 className="text-xl font-semibold mb-1">Sales history</h1>
      <p className="text-stone-500 text-sm mb-4">All sales — quick &amp; tables, by week.</p>

      {weeks.size === 0 ? (
        <p className="text-stone-400 text-sm text-center py-10">No sales yet.</p>
      ) : (
        [...weeks.entries()].map(([weekKey, days]) => {
          const weekSales = [...days.values()].flat()
          const weekTotal = weekSales.reduce((a, s) => a + s.totalUsd, 0)
          const weekTips  = weekSales.reduce((a, s) => a + s.tipUsd, 0)
          return (
            <div key={weekKey} className="mb-6">
              {/* week summary — the headline metric per week (was the single monthly banner) */}
              <div className="mb-3 flex items-center justify-between rounded-2xl bg-amber-800 px-4 py-3 text-white">
                <span className="text-sm font-medium">{calendar.formatWeekRange(weekKey)}</span>
                <span className="text-right">
                  <span className="text-lg font-semibold tabular-nums">{formatUSD(weekTotal)}</span>
                  <span className="block text-xs text-amber-100 tabular-nums">
                    {weekSales.length} {weekSales.length === 1 ? 'sale' : 'sales'}{weekTips > 0 && ` · tips ${formatUSD(weekTips)}`}
                  </span>
                </span>
              </div>

              {[...days.entries()].map(([dk, rows]) => {
                const dTotal = rows.reduce((a, s) => a + s.totalUsd, 0)
                const dTips  = rows.reduce((a, s) => a + s.tipUsd, 0)
                return (
                  <div key={dk} className="mb-4">
                    <div className="flex items-center justify-between mb-2">
                      <p className="text-stone-400 text-xs uppercase tracking-wide">{calendar.formatLongDate(dk)}</p>
                      <p className="text-xs text-stone-500 tabular-nums">
                        {rows.length} {rows.length === 1 ? 'sale' : 'sales'} · {formatUSD(dTotal)}
                        {dTips > 0 && ` · tips ${formatUSD(dTips)}`}
                      </p>
                    </div>
                    <ul className="space-y-2">
                      {rows.map(s => <Row key={s.id} sale={s} tabOpen={!!s.tabId && openTabIds.has(s.tabId)} canEditDate={canEditDate} />)}
                    </ul>
                  </div>
                )
              })}
            </div>
          )
        })
      )}
    </div>
  )
}

/** A CLOSED table's sale links into its bill (reopen / edit date / tip live there); an
 *  open-tab split payment is not a finished bill, so it renders plainly; a walk-in keeps
 *  an inline date editor. */
function Row({ sale, tabOpen, canEditDate }: { sale: PosSaleRow; tabOpen: boolean; canEditDate: boolean }) {
  const timeOf = getAcornPos().calendar.formatSaleTime
  const inner = (
    <>
      <span className="w-11 shrink-0 text-xs text-stone-400 tabular-nums">{timeOf(sale.occurredAt)}</span>
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium text-stone-800 truncate">
          {sale.tabLabel ?? (sale.note
            ? sale.note
            : <span className="text-stone-500 font-normal">Walk-in</span>)}
        </p>
        <p className="text-stone-500 text-xs truncate">{itemSummary(sale) || 'No items'}</p>
      </div>
      <span className="shrink-0 text-sm font-semibold text-stone-800 tabular-nums">{formatUSD(paidOf(sale))}</span>
    </>
  )

  if (sale.tabId && !tabOpen) {
    return (
      <li>
        <Link
          href={`/pos/tables/${sale.tabId}`}
          className="flex items-center gap-3 bg-white rounded-2xl border border-stone-100 shadow-sm px-4 py-3 active:bg-stone-50"
        >
          {inner}
        </Link>
      </li>
    )
  }
  if (sale.tabId) {
    // Open tab (split payment still in progress) — show the row but don't link to the live editor.
    return (
      <li className="flex items-center gap-3 bg-white rounded-2xl border border-stone-100 shadow-sm px-4 py-3">
        {inner}
      </li>
    )
  }
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 bg-white rounded-2xl border border-stone-100 shadow-sm px-4 py-3">
      {inner}
      {canEditDate && <SaleDateEditor saleId={sale.id} occurredAt={sale.occurredAt} businessDate={sale.businessDate} label="Edit date" className="shrink-0 text-xs text-stone-400" />}
    </li>
  )
}

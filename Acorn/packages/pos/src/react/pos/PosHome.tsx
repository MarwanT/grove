'use client'

import { useState } from 'react'
import { ChevronLeft, AlertTriangle } from 'lucide-react'
import TablesBoard from '../tables/TablesBoard'
import PosClient, { type PosProduct } from './PosClient'
import { usePosBack } from './usePosBack'
import { useAcornPos } from '../providers'
import type { RefSection } from '../../core/offline'
import type { SectionRef } from '../../core/flows'

export type TodayTotal = { revenue: number; count: number }

/**
 * One POS screen. The tables board is the base; "+ Quick sale" swaps in the walk-in
 * cart in place (local state — no route change, so it stays offline-first). Both flows
 * share the server-loaded menu; the board keeps its own IndexedDB tab state.
 */
export default function PosHome({
  products, sections, todayTotal, todayClosed = false, businessDate,
}: {
  products: PosProduct[]
  sections: RefSection[]
  todayTotal: TodayTotal
  /** Today's drawer has already been counted — a further sale invalidates that count. */
  todayClosed?: boolean
  /** The business day a sale rung now belongs to — the default date on both surfaces. */
  businessDate: string
}) {
  const [mode, setMode] = useState<'board' | 'quick'>('board')
  const { calendar } = useAcornPos()
  usePosBack(mode === 'quick', () => setMode('board'))   // browser Back → leave quick sale

  // Shown on BOTH paths — a sale can be rung from the board or from quick sale, and
  // either one invalidates a count that has already been taken. The still-open notice is
  // the decided mitigation for a forgotten close: after midnight the day's trade keeps
  // filing on yesterday's date until someone closes it, and this is the screen they see.
  const stillOpen = businessDate !== calendar.today()
  const banner = todayClosed ? <DayClosedBanner />
    : stillOpen ? <DayStillOpenBanner label={calendar.formatLongDate(businessDate)} /> : null

  if (mode === 'quick') {
    return (
      <div className="max-w-2xl mx-auto px-4 pt-6 pb-8">
        <button
          onClick={() => setMode('board')}
          className="inline-flex items-center gap-1 text-stone-500 text-sm mb-3"
        >
          <ChevronLeft size={16} /> Tables
        </button>
        {banner}
        <h1 className="text-xl font-semibold mb-3">Quick sale</h1>
        <PosClient products={products} sections={sections as unknown as SectionRef[]} businessDate={businessDate} />
      </div>
    )
  }

  return (
    <>
      {banner && <div className="max-w-2xl mx-auto px-4 pt-4">{banner}</div>}
      <TablesBoard
        products={products}
        sections={sections}
        todayTotal={todayTotal}
        businessDate={businessDate}
        onQuickSale={() => setMode('quick')}
      />
    </>
  )
}

/**
 * Warns rather than blocks. Refusing a paying customer at 9:15pm because the drawer was
 * counted at 9:00 would be a worse failure than a stale count — so the sale goes
 * through, and the cashier is told what it costs them: another count before they leave.
 */
function DayStillOpenBanner({ label }: { label: string }) {
  return (
    <div className="mb-3 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
      <AlertTriangle size={16} className="mt-0.5 shrink-0" />
      <p><strong>{label} is still open.</strong> Sales keep filing on that day until it is closed — close it from Day close when the shift ends.</p>
    </div>
  )
}

function DayClosedBanner() {
  return (
    <div className="mb-3 rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 flex items-start gap-2">
      <AlertTriangle size={16} className="shrink-0 mt-0.5 text-amber-700" />
      <p className="text-sm text-amber-900">
        Today&apos;s drawer is already counted. A sale now means the day needs re-counting
        before you leave — you can redo it on{' '}
        <a href="/day-close" className="underline font-medium">Close the day</a>.
      </p>
    </div>
  )
}

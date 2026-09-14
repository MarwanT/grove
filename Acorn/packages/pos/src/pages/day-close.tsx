import { AlertTriangle, Check } from 'lucide-react'
import { createAdminClient, getAcornPos } from '../server'
import { formatUSD, formatLbp } from '../core/money'
import { dayExpected, getDayClose, listDayCloses, currentBusinessDate } from '../core/ledger'
import { DayCloseForm } from '../react'
import { RecountForm, ReviewButton } from '../react'
import { currentRole } from '../server'


/**
 * End-of-day close. Design: docs/day-close-2026-08-07.md
 *
 * Expected drawer contents = sale revenue + tips for the business date (tips
 * are not revenue, but they are physically in the drawer). Each currency reconciles
 * in its own native units — see lib/domain/ledger/dayClose.ts for why.
 */
export default async function DayClosePage() {
  const supabase = createAdminClient()
  const { calendar, currencies } = getAcornPos()
  // Deliberately NOT caught (the POS and the bill fall back to the calendar date): a wrong
  // default here closes the wrong day, and a 500 is the better failure on this screen.
  const today = await currentBusinessDate(supabase)   // the open business day, not the calendar date
  const calendarToday = calendar.today()

  const [expected, existing, recent, openTabs, role] = await Promise.all([
    dayExpected(supabase, today),
    getDayClose(supabase, today),
    listDayCloses(supabase, 14),
    // The same scope close_day enforces: a tab from this day or earlier. A later day's tab
    // cannot have contributed to this drawer.
    supabase.from('tabs').select('id', { count: 'exact', head: true }).eq('status', 'open').lte('business_date', today),
    currentRole(),
  ])
  // This page only ever shows today's close, and a cashier may re-count today — the
  // late-customer case. Reaching into a previous day stays owner-only, enforced in
  // PATCH /api/day-closes/[id].
  const canRecount = role === 'owner' || role === 'cashier'

  return (
    <div className="px-5 py-6 pb-28 max-w-lg mx-auto">
      <h1 className="text-2xl font-semibold text-stone-800">Close the day</h1>
      <p className="text-stone-500 text-sm mt-1">{calendar.formatLongDate(today)}</p>
      {today !== calendarToday && (
        <p className="mt-2 rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-sm text-amber-900">
          This day is still open — it is now {calendar.formatLongDate(calendarToday)}. Sales keep landing on it until you close it.
        </p>
      )}

      <div className="mt-6">
        {existing ? (
          <ClosedCard close={existing} expected={expected} canRecount={canRecount} />
        ) : (
          <DayCloseForm
            businessDate={today}
            expected={expected}
            openTabCount={openTabs.count ?? 0}
          />
        )}
      </div>

      {recent.length > 0 && (
        <section className="mt-10">
          <h2 className="text-sm font-medium text-stone-500 mb-3">Recent closes</h2>
          <ul className="space-y-2">
            {recent.map(c => (
              <li
                key={c.id}
                className="rounded-xl border border-stone-200 bg-white px-4 py-3 flex items-center justify-between"
              >
                <div>
                  <p className="text-sm font-medium text-stone-800">{calendar.formatLongDate(c.businessDate)}</p>
                  <p className="text-xs text-stone-500 mt-0.5">
                    {c.varianceUsd === 0 && c.varianceLbp === 0
                      ? 'Balanced'
                      : `${formatUSD(c.varianceUsd)}${currencies.secondary ? ` · ${formatLbp(c.varianceLbp, currencies.secondary.label)}` : ''}`}
                  </p>
                </div>
                <div className="flex items-center gap-2 text-xs">
                  {c.staleAt && (
                    <span className="text-amber-700 flex items-center gap-1">
                      <AlertTriangle size={13} /> stale
                    </span>
                  )}
                  {c.reviewedAt ? (
                    <span className="text-emerald-700 flex items-center gap-1">
                      <Check size={13} /> reviewed
                    </span>
                  ) : (
                    <span className="text-stone-400">unreviewed</span>
                  )}
                  {/* Owner sign-off — the control the RBAC posture names; the route refuses a cashier. */}
                  {role === 'owner' && <ReviewButton id={c.id} reviewed={c.reviewedAt != null} />}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

function ClosedCard({ close, expected, canRecount }: {
  close: Awaited<ReturnType<typeof getDayClose>>
  expected: { usd: number; lbp: number }
  canRecount: boolean
}) {
  if (!close) return null
  const balanced = close.varianceUsd === 0 && close.varianceLbp === 0

  return (
    <div className="rounded-xl border border-stone-200 bg-white px-4 py-4 space-y-3">
      <p className="flex items-center gap-2 font-medium text-stone-800">
        <Check size={18} className="text-emerald-600" /> Closed
      </p>

      <dl className="text-sm space-y-1">
        <Row label="Counted"  usd={close.countedUsd}  lbp={close.countedLbp} />
        <Row label="Expected" usd={close.expectedUsd} lbp={close.expectedLbp} />
        <Row label="Difference" usd={close.varianceUsd} lbp={close.varianceLbp} emphasis={!balanced} />
      </dl>

      {close.note && <p className="text-sm text-stone-600 bg-stone-50 rounded-lg px-3 py-2">{close.note}</p>}

      {canRecount && (
        <RecountForm
          dayCloseId={close.id}
          expected={expected}
          currentUsd={close.countedUsd}
          currentLbp={close.countedLbp}
        />
      )}

      {close.staleAt && (
        <p className="text-sm text-amber-900 bg-amber-50 rounded-lg px-3 py-2 flex items-start gap-2">
          <AlertTriangle size={16} className="shrink-0 mt-0.5" />
          <span>
            A sale from this day changed after it was closed, so these figures no longer
            match the ledger.{' '}
            {canRecount
              ? 'Re-count the drawer above to bring it back in line.'
              : 'Ask an owner to re-count it.'}
          </span>
        </p>
      )}
    </div>
  )
}

function Row({ label, usd, lbp, emphasis }: { label: string; usd: number; lbp: number; emphasis?: boolean }) {
  const { currencies: { secondary } } = getAcornPos()
  return (
    <div className="flex justify-between">
      <dt className="text-stone-500">{label}</dt>
      <dd className={emphasis ? 'font-medium text-amber-800' : 'text-stone-800'}>
        {formatUSD(usd)}{secondary && ` · ${formatLbp(lbp, secondary.label)}`}
      </dd>
    </div>
  )
}

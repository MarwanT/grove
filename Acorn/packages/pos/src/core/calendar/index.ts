/**
 * The business calendar: which local day an instant belongs to, day and week starts as
 * UTC instants, and the date formatters that must agree with them — all pinned to ONE
 * time zone, the host's. The deployed server renders in UTC, where an unpinned call would
 * show a late-evening local instant as the previous day.
 */
export type BusinessCalendar = {
  timeZone: string
  /** Local calendar date (YYYY-MM-DD) of now. */
  today(): string
  /** Local calendar date (YYYY-MM-DD) of an instant — the key history views group by, and
   *  the value an `<input type="date">` expects. */
  dayOf(iso: string): string
  /** UTC instant (ISO) of the START of a local calendar day — the correct lower bound for
   *  a "today"/"this month" [from, to) window, DST included. Defaults to today. */
  dayStartIso(day?: string): string
  /** The Monday (YYYY-MM-DD) of the local week containing `iso` (weeks run Mon–Sun). */
  weekStartDay(iso: string): string
  /** UTC instant at the start of the local week containing `iso`. */
  weekStartIso(iso?: string): string
  /** ISO instant for a backdated sale on a local calendar `day`: noon UTC, which lands on
   *  that same day anywhere between UTC−11 and UTC+12, far from the midnight boundary. */
  middayUtcIso(day: string): string
  formatDate(iso: string | null | undefined): string
  /** Long date of a day string (e.g. "Friday 31 July"). */
  formatLongDate(day: string): string
  /** Long local date of a full ISO instant — for a recorded sale, whose `occurred_at`
   *  carries a time. */
  formatSaleDate(iso: string): string
  /** Local time-of-day (HH:mm) of an instant. */
  formatSaleTime(iso: string): string
  /** "28 Jul – 3 Aug" for a week given its Monday (YYYY-MM-DD). */
  formatWeekRange(mondayDay: string): string
}

export function createBusinessCalendar(timeZone: string): BusinessCalendar {
  const localDate = (d: Date): string =>
    new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)

  /** Minutes the zone is ahead of UTC at instant `d` (DST-aware). */
  const offsetMinutes = (d: Date): number => {
    const p = new Intl.DateTimeFormat('en-US', {
      timeZone, hour12: false,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    }).formatToParts(d).reduce<Record<string, string>>((a, x) => { a[x.type] = x.value; return a }, {})
    const hour = p.hour === '24' ? '00' : p.hour   // some engines render midnight as 24
    const asIfUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +hour, +p.minute, +p.second)
    return Math.round((asIfUtc - d.getTime()) / 60_000)
  }

  const today = () => localDate(new Date())
  const dayOf = (iso: string) => localDate(new Date(iso))

  const dayStartIso = (day: string = today()): string => {
    const naive = new Date(`${day}T00:00:00Z`)
    // Two-pass: the offset sampled at ${day}T00:00Z is wrong when a DST transition sits
    // between the real midnight and the sample (spring-forward day: an hour of the previous
    // day leaks in). Re-sample at the first candidate; if it disagrees, the second offset is
    // the one in force at the boundary. Also correct on the fall-back day and no-op otherwise.
    const first  = offsetMinutes(naive)
    const second = offsetMinutes(new Date(naive.getTime() - first * 60_000))
    return new Date(naive.getTime() - second * 60_000).toISOString()
  }

  const weekStartDay = (iso: string): string => {
    const noon = new Date(`${dayOf(iso)}T12:00:00Z`)   // noon UTC of that local day
    const dow  = noon.getUTCDay()                       // 0=Sun … 6=Sat
    noon.setUTCDate(noon.getUTCDate() - (dow === 0 ? 6 : dow - 1))   // back to Monday
    return noon.toISOString().slice(0, 10)
  }

  return {
    timeZone,
    today,
    dayOf,
    dayStartIso,
    weekStartDay,
    weekStartIso: (iso: string = new Date().toISOString()) => dayStartIso(weekStartDay(iso)),
    middayUtcIso: (day: string) => `${day}T12:00:00.000Z`,
    formatDate: (iso) => {
      if (!iso) return '—'
      return new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone })
    },
    formatLongDate: (day) =>
      new Date(day + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'long', day: '2-digit', month: 'long', timeZone }),
    formatSaleDate: (iso) =>
      new Date(iso).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone }),
    formatSaleTime: (iso) =>
      new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone }),
    formatWeekRange: (mondayDay) => {
      const d = new Date(`${mondayDay}T12:00:00Z`)
      const fmt = (x: Date) => x.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
      const mon = fmt(d)
      d.setUTCDate(d.getUTCDate() + 6)
      return `${mon} – ${fmt(d)}`
    },
  }
}

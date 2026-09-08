import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export function formatUSD(amount: number | null | undefined): string {
  if (amount == null) return '—'
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(amount)
}

/**
 * Higher-precision USD formatter for sub-cent values — per-gram prices,
 * LBP→USD conversions, anything where the standard 2-decimal `formatUSD`
 * would lose meaningful digits ($0.00053 rounding to $0.00).
 */
export function formatUSDFine(amount: number | null | undefined, minDecimals = 3, maxDecimals = 4): string {
  if (amount == null) return '—'
  return new Intl.NumberFormat('en-US', {
    style: 'currency', currency: 'USD',
    minimumFractionDigits: minDecimals,
    maximumFractionDigits: Math.max(minDecimals, maxDecimals),
  }).format(amount)
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—'
  // timeZone pinned like every sibling formatter: the deployed server renders in UTC,
  // where an unpinned call would show late-evening Beirut instants as the previous day.
  return new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: TZ })
}

const TZ = 'Asia/Beirut'

function localDate(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(d)
}

export function todayInBeirut(): string {
  return localDate(new Date())
}

/** Minutes Beirut is ahead of UTC at instant `d` (DST-aware: +120 or +180). */
function beirutOffsetMinutes(d: Date): number {
  const p = new Intl.DateTimeFormat('en-US', {
    timeZone: TZ, hour12: false,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(d).reduce<Record<string, string>>((a, x) => { a[x.type] = x.value; return a }, {})
  const hour = p.hour === '24' ? '00' : p.hour   // some engines render midnight as 24
  const asIfUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +hour, +p.minute, +p.second)
  return Math.round((asIfUtc - d.getTime()) / 60_000)
}

/**
 * UTC instant (ISO) of the START of a Beirut calendar day — the correct lower
 * bound for a "today"/"this month" [from, to) window. Naive `${day}T00:00:00Z`
 * lands ~2–3h late (Beirut is UTC+2/+3), which for the first hours of the day
 * inverts the window (from > now) and shows $0; anchoring to the real Beirut
 * midnight fixes that, DST included. Defaults to today.
 */
export function beirutDayStartIso(day: string = todayInBeirut()): string {
  const naive = new Date(`${day}T00:00:00Z`)
  // Two-pass: the offset sampled at ${day}T00:00Z (≈02–03:00 Beirut) is wrong when a
  // DST transition sits between the real midnight and the sample (spring-forward day:
  // +180 sampled vs +120 at the boundary → an hour of the previous day leaks in).
  // Re-sample at the first candidate; if it disagrees, the second offset is the one
  // in force at the boundary. Also correct on the fall-back day and no-op otherwise.
  const first  = beirutOffsetMinutes(naive)
  const second = beirutOffsetMinutes(new Date(naive.getTime() - first * 60_000))
  return new Date(naive.getTime() - second * 60_000).toISOString()
}

/**
 * The Monday (YYYY-MM-DD) of the Beirut week containing `iso` (weeks run Mon–Sun).
 * Uses UTC-noon arithmetic on the Beirut calendar day, so it's DST/timezone-safe and
 * a calendar date's weekday is stable regardless of where the code runs.
 */
export function beirutWeekStartDay(iso: string): string {
  const noon = new Date(`${beirutDayOf(iso)}T12:00:00Z`)   // noon UTC of that Beirut day
  const dow  = noon.getUTCDay()                            // 0=Sun … 6=Sat
  noon.setUTCDate(noon.getUTCDate() - (dow === 0 ? 6 : dow - 1))   // back to Monday
  return noon.toISOString().slice(0, 10)
}

/** UTC instant at the start of the Beirut week containing `iso` — a [from, to) lower
 *  bound that lands on complete weeks. */
export function beirutWeekStartIso(iso: string = new Date().toISOString()): string {
  return beirutDayStartIso(beirutWeekStartDay(iso))
}

/** "28 Jul – 3 Aug" for a week given its Monday (YYYY-MM-DD). */
export function formatWeekRange(mondayDay: string): string {
  const d = new Date(`${mondayDay}T12:00:00Z`)
  const fmt = (x: Date) => x.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
  const mon = fmt(d)
  d.setUTCDate(d.getUTCDate() + 6)
  return `${mon} – ${fmt(d)}`
}

export function tomorrowInBeirut(): string {
  const d = new Date()
  d.setDate(d.getDate() + 1)
  return localDate(d)
}

/**
 * ISO instant for a backdated sale on a Beirut calendar `day` (YYYY-MM-DD). Noon
 * UTC = early-afternoon Beirut (UTC+2/+3), so it always lands on that same Beirut
 * day — no DST math, and far from the midnight boundary that day-grouping keys on
 * (`Intl … timeZone: 'Asia/Beirut'`). Use for a sale whose real time-of-day is
 * unknown; a same-day sale should keep its real `new Date().toISOString()`.
 */
export function middayUtcIso(day: string): string {
  return `${day}T12:00:00.000Z`
}

export function formatLongDate(iso: string): string {
  return new Date(iso + 'T12:00:00').toLocaleDateString('en-GB', {
    weekday: 'long', day: '2-digit', month: 'long', timeZone: TZ,
  })
}

/** Beirut calendar day (YYYY-MM-DD) of an instant — the key history views group by,
 *  and the value a `<input type="date">` expects. */
export function beirutDayOf(iso: string): string {
  return localDate(new Date(iso))
}

/** Long Beirut date of a full ISO instant (e.g. "Friday 31 July") — for a recorded
 *  sale, whose `occurred_at` carries a time, unlike the day-string `formatLongDate`. */
export function formatSaleDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-GB', {
    weekday: 'long', day: 'numeric', month: 'long', timeZone: TZ,
  })
}

/** Beirut time-of-day (HH:mm) of an instant — companion to `formatSaleDate`. */
export function formatSaleTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-GB', {
    hour: '2-digit', minute: '2-digit', timeZone: TZ,
  })
}

export function formatGrams(g: number): string {
  if (g >= 1000) return `${(g / 1000).toFixed(g % 1000 === 0 ? 0 : 1)}kg`
  return `${Math.round(g)}g`
}

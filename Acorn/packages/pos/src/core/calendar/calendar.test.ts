import { describe, it, expect } from 'vitest'
import { createBusinessCalendar } from './index'

const cal = createBusinessCalendar('Asia/Beirut')

const beirutDay = (iso: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Beirut' }).format(new Date(iso))
const weekdayOf = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay()   // 0=Sun … 6=Sat
const addUtcDays = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10)
}

describe('beirutDayStartIso', () => {
  it('anchors to true Beirut midnight in summer (EEST, UTC+3)', () => {
    // 2026-07-15 00:00 +03:00 === 2026-07-14 21:00 UTC
    expect(cal.dayStartIso('2026-07-15')).toBe('2026-07-14T21:00:00.000Z')
  })

  it('anchors to true Beirut midnight in winter (EET, UTC+2)', () => {
    // 2026-01-15 00:00 +02:00 === 2026-01-14 22:00 UTC
    expect(cal.dayStartIso('2026-01-15')).toBe('2026-01-14T22:00:00.000Z')
  })

  it('is strictly earlier than the naive UTC-midnight it replaces', () => {
    // The naive `${day}T00:00:00Z` lands 2–3h late; the corrected instant must be
    // before it, so a "today" window that ends at `now` can never invert to empty.
    const naive = Date.parse('2026-07-15T00:00:00Z')
    expect(Date.parse(cal.dayStartIso('2026-07-15'))).toBeLessThan(naive)
  })

  it('spring-forward day (00:00–00:59 does not exist): starts at the transition instant', () => {
    // Lebanon DST 2026 starts Sun 2026-03-29 00:00 → clocks jump to 01:00 EEST.
    // The day's first real instant is 2026-03-28T22:00Z (01:00 EEST). Sampling the
    // offset at ${day}T00:00Z (≈03:00 EEST, +180) would land 21:00Z — one hour of the
    // PREVIOUS Beirut day. Verified against Intl: 21:xxZ renders as 03-28 23:xx.
    expect(cal.dayStartIso('2026-03-29')).toBe('2026-03-28T22:00:00.000Z')
  })

  it('fall-back day (23:00–23:59 repeats): starts at the post-transition midnight', () => {
    // Lebanon DST 2026 ends Sun 2026-10-25 00:00 EEST → clocks fall back to 23:00 EET.
    // Beirut renders 2026-10-24T22:00Z as 10-25 00:00 (+120) — the day's true start.
    expect(cal.dayStartIso('2026-10-25')).toBe('2026-10-24T22:00:00.000Z')
  })

  it('every returned instant renders as 00:00 of the requested Beirut day (or its first real minute)', () => {
    const fmt = (iso: string) => new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Beirut', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hour12: false,
    }).format(new Date(iso))
    expect(fmt(cal.dayStartIso('2026-07-15'))).toBe('2026-07-15, 00:00')
    expect(fmt(cal.dayStartIso('2026-01-15'))).toBe('2026-01-15, 00:00')
    expect(fmt(cal.dayStartIso('2026-03-29'))).toBe('2026-03-29, 01:00')   // 00:00 skipped
    expect(fmt(cal.dayStartIso('2026-10-25'))).toBe('2026-10-25, 00:00')
  })
})

describe('formatDate', () => {
  it('renders the Beirut calendar day, not the runtime TZ day', () => {
    // 22:45 UTC is already the NEXT day in Beirut (+2/+3). On a UTC server (the
    // deployed Worker) an un-pinned toLocaleDateString would show 05 Aug.
    expect(cal.formatDate('2026-08-05T22:45:00Z')).toBe('06 Aug 2026')
  })
  it('renders a plain afternoon instant unambiguously', () => {
    expect(cal.formatDate('2026-08-05T12:00:00Z')).toBe('05 Aug 2026')
  })
  it('dashes on null/undefined', () => {
    expect(cal.formatDate(null)).toBe('—')
    expect(cal.formatDate(undefined)).toBe('—')
  })
})

describe('beirutWeekStartDay', () => {
  const samples = ['2026-08-03', '2026-08-05', '2026-08-09', '2026-01-15', '2026-03-29', '2026-12-31']

  it('always returns a Monday', () => {
    for (const d of samples) expect(weekdayOf(cal.weekStartDay(`${d}T12:00:00Z`))).toBe(1)
  })

  it('is idempotent — a Monday maps to itself', () => {
    const mon = cal.weekStartDay('2026-08-05T12:00:00Z')
    expect(cal.weekStartDay(`${mon}T12:00:00Z`)).toBe(mon)
  })

  it('Sunday belongs to the week that started the previous Monday', () => {
    const mon = cal.weekStartDay('2026-08-05T12:00:00Z')
    const sun = addUtcDays(mon, 6)
    expect(weekdayOf(sun)).toBe(0)                              // it really is a Sunday
    expect(cal.weekStartDay(`${sun}T12:00:00Z`)).toBe(mon)    // same week
  })

  it('the following Monday starts a new week', () => {
    const mon = cal.weekStartDay('2026-08-05T12:00:00Z')
    const next = addUtcDays(mon, 7)
    expect(cal.weekStartDay(`${next}T12:00:00Z`)).toBe(next)
  })

  it('keys on the Beirut day, not the UTC day, near midnight', () => {
    // 22:00 UTC is already the next day in Beirut (UTC+2/+3) → same Beirut week as noon next day
    expect(cal.weekStartDay('2026-08-02T22:00:00Z')).toBe(cal.weekStartDay('2026-08-03T09:00:00Z'))
  })
})

describe('formatWeekRange', () => {
  it('formats Monday → Sunday of the week', () => {
    const mon = cal.weekStartDay('2026-08-05T12:00:00Z')
    expect(mon).toBe('2026-08-03')
    // A literal, not the implementation's own expression: the earlier form could not fail.
    expect(cal.formatWeekRange(mon)).toBe('3 Aug – 9 Aug')
    expect(cal.formatWeekRange('2026-12-28')).toBe('28 Dec – 3 Jan')
  })
})

describe('formatLongDate', () => {
  it('names a calendar day in the business zone, whatever the runtime zone', () => {
    expect(cal.formatLongDate('2026-08-05')).toBe('Wednesday 05 August')
    expect(cal.formatLongDate('2026-01-01')).toBe('Thursday 01 January')
  })
})

describe('middayUtcIso', () => {
  it('produces noon UTC on the given day', () => {
    expect(cal.middayUtcIso('2026-07-31')).toBe('2026-07-31T12:00:00.000Z')
  })

  it('lands on the same Beirut calendar day it names — summer (UTC+3)', () => {
    expect(beirutDay(cal.middayUtcIso('2026-07-31'))).toBe('2026-07-31')
  })

  it('lands on the same Beirut calendar day it names — winter (UTC+2)', () => {
    expect(beirutDay(cal.middayUtcIso('2026-01-15'))).toBe('2026-01-15')
  })

  it('stays clear of the midnight boundary that day-grouping keys on', () => {
    // A backdated sale must never spill into the neighbouring day. Noon UTC is
    // ~14–15:00 Beirut — hours from either midnight — so the grouped day is exact.
    for (const day of ['2026-03-29', '2026-10-25', '2026-12-31', '2026-06-01']) {
      expect(beirutDay(cal.middayUtcIso(day))).toBe(day)
    }
  })
})

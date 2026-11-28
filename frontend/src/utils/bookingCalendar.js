/**
 * frontend/src/utils/bookingCalendar.js
 * BOOKING-CAL-1 — pure helpers for the month calendar on the public booking page.
 * `slots` are ISO UTC strings; `tz` is the IANA zone the visitor sees. No React here so it can be tested in node.
 */
export const dayKeyOf = (iso, tz) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso))

const utcDate = (key) => { const [y, m, d] = key.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)) }

/** Group slots by local day, then lay the days out as Monday-first month grids. */
export function buildCalendar(slots, tz) {
  const byDay = new Map()
  ;(slots || []).forEach((s) => {
    const k = dayKeyOf(s, tz)
    if (!byDay.has(k)) byDay.set(k, [])
    byDay.get(k).push(s)
  })
  byDay.forEach((list) => list.sort())
  const dayKeys = [...byDay.keys()].sort()
  const monthKeys = [...new Set(dayKeys.map((k) => k.slice(0, 7)))]
  const months = monthKeys.map((mk) => {
    const [y, m] = mk.split('-').map(Number)
    const first = new Date(Date.UTC(y, m - 1, 1))
    const lead = (first.getUTCDay() + 6) % 7            // Monday = 0
    const total = new Date(Date.UTC(y, m, 0)).getUTCDate()
    const cells = Array.from({ length: lead }, () => null)
    for (let d = 1; d <= total; d++) {
      const key = `${mk}-${String(d).padStart(2, '0')}`
      cells.push({ key, n: d, count: (byDay.get(key) || []).length })
    }
    return { key: mk, label: new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(first), cells }
  })
  return { byDay, dayKeys, months }
}

export const dayTitle = (key) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' }).format(utcDate(key))

export const dayLong = (key) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' }).format(utcDate(key))

/** BOOKING-UI-C — the Monday-to-Sunday week that holds `key`, with each day's count of open times. */
export function weekOf(key, byDay) {
  const d = utcDate(key)
  const mon = new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * 86400000)
  return Array.from({ length: 7 }, (_, i) => {
    const day = new Date(mon.getTime() + i * 86400000)
    const k = day.toISOString().slice(0, 10)
    return {
      key: k, n: day.getUTCDate(),
      wd: new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short' }).format(day),
      count: (byDay.get(k) || []).length,
    }
  })
}

/** Move a day key by `days` (negative to go back). */
export const shiftDay = (key, days) => new Date(utcDate(key).getTime() + days * 86400000).toISOString().slice(0, 10)

/** BOOKING-UI-C — split one day's times into Morning / Afternoon / Evening, in the visitor's zone. Empty parts are dropped. */
export function groupTimes(times, tz) {
  const hourOf = (iso) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', hourCycle: 'h23' }).format(new Date(iso)))
  const parts = [{ label: 'Morning', items: [] }, { label: 'Afternoon', items: [] }, { label: 'Evening', items: [] }]
  ;(times || []).forEach((t) => { const h = hourOf(t); parts[h < 12 ? 0 : h < 17 ? 1 : 2].items.push(t) })
  return parts.filter((p) => p.items.length)
}

/** "1 hour", "40 min", "1 hr 30 min" */
export function fmtDuration(min) {
  const m = Number(min) || 0
  if (!m) return ''
  if (m < 60) return `${m} min`
  const h = Math.floor(m / 60), r = m % 60
  return r ? `${h} hr ${r} min` : `${h} ${h === 1 ? 'hour' : 'hours'}`
}

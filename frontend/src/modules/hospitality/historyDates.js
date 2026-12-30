// HISTORY-FIND-1: the periods on Order history. A day is 'YYYY-MM-DD' in Lagos.
export const PERIODS = [['today', 'Today'], ['yesterday', 'Yesterday'], ['7', 'Last 7 days'], ['30', 'Last 30 days'], ['90', 'Last 90 days'], ['all', 'All time'], ['pick', 'Pick dates']]

export const lagosDay = (ms = Date.now()) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' })

/** What to send the server for a period. */
export function periodParams(period, now = Date.now()) {
  if (period.key === 'today') return { days: 0, date_from: lagosDay(now), date_to: lagosDay(now) }
  if (period.key === 'yesterday') { const y = lagosDay(now - 86400000); return { days: 0, date_from: y, date_to: y } }
  if (period.key === 'pick') return { days: 0, date_from: period.from, date_to: period.to }
  return { days: period.key === 'all' ? 0 : Number(period.key) }
}

/** HISTORY-FIND-2: the From and To days a period covers (both included). Not for 'all'. */
export function periodRange(period, now = Date.now()) {
  if (period.key === 'pick') return { from: period.from, to: period.to }
  if (period.key === 'yesterday') { const y = lagosDay(now - 86400000); return { from: y, to: y } }
  const back = period.key === 'today' ? 0 : Number(period.key) - 1
  return { from: lagosDay(now - back * 86400000), to: lagosDay(now) }
}

const nice = (d, opts) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', ...opts })

/** The words on the period button: 'Last 7 days', '25 Dec', '25 to 30 Dec', '28 Nov to 3 Dec'. */
export function periodLabel(period, now = Date.now()) {
  if (period.key !== 'pick') return PERIODS.find(([k]) => k === period.key)[1]
  const { from, to } = period
  const year = from.slice(0, 4) === lagosDay(now).slice(0, 4) && to.slice(0, 4) === from.slice(0, 4) ? undefined : 'numeric'
  const full = { day: 'numeric', month: 'short', year }
  if (from === to) return nice(from, full)
  return `${from.slice(0, 7) === to.slice(0, 7) ? nice(from, { day: 'numeric' }) : nice(from, full)} to ${nice(to, full)}`
}

/** The cells of one month, Monday first: null for the blanks before the 1st. month is 'YYYY-MM'. */
export function monthCells(month) {
  const [y, m] = month.split('-').map(Number)
  const lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7
  const length = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return [...Array(lead).fill(null), ...Array.from({ length }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`)]
}

export const moveMonth = (month, by) => {
  const [y, m] = month.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7)
}

/** Tapping days: the first tap starts a range, the second ends it (in either order), a third starts again. */
export function tapDay(range, day) {
  if (!range.from || range.to) return { from: day, to: null }
  return day < range.from ? { from: day, to: range.from } : { from: range.from, to: day }
}

/** [text, isMatch] pieces of text, for highlighting what was searched for. */
export function pieces(text, needle) {
  const n = (needle || '').trim().toLowerCase()
  const s = String(text)
  if (!n) return [[s, false]]
  const out = []
  let at = 0
  for (let i = s.toLowerCase().indexOf(n); i >= 0; i = s.toLowerCase().indexOf(n, at)) {
    if (i > at) out.push([s.slice(at, i), false])
    out.push([s.slice(i, i + n.length), true])
    at = i + n.length
  }
  if (at < s.length) out.push([s.slice(at), false])
  return out
}

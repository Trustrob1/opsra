// REPORT-2: the sums behind Reservations > All bookings (kept apart so they can be tested).
import { SOURCE_KEYS, sourceLabel } from './sources.js'

export const STATUS_FILTERS = [
  ['all', 'All', () => true],
  ['house', 'In house', (r) => r.status === 'checked_in'],
  ['coming', 'Coming up', (r) => ['confirmed', 'held'].includes(r.status)],
  ['stayed', 'Stayed (in house or checked out)', (r) => ['checked_in', 'checked_out'].includes(r.status)],
  ['done', 'Checked out', (r) => r.status === 'checked_out'],
  ['off', 'Cancelled or no-show', (r) => ['cancelled', 'no_show'].includes(r.status)],
]
const gone = (r) => ['cancelled', 'no_show'].includes(r.status)
// money never counts a cancelled or no-show booking
export const roomTotal = (rows) => rows.reduce((n, r) => n + (gone(r) ? 0 : (r.total_kobo || 0)), 0)
export const roomNights = (rows) => rows.reduce((n, r) => n + (gone(r) ? 0 : (r.nights || 0)), 0)
const key = (r) => (SOURCE_KEYS.includes(r.source) ? r.source : 'staff')
export const channelTotals = (rows) => [['all', 'All channels', rows], ...SOURCE_KEYS.map((k) => [k, sourceLabel(k), rows.filter((r) => key(r) === k)])]
  .map(([k, label, list]) => ({ key: k, label, count: list.length, total_kobo: roomTotal(list) }))
export const byChannel = (rows, channel) => (channel === 'all' ? rows : rows.filter((r) => key(r) === channel))

// a name or note that starts like a formula must stay text when the file is opened in a spreadsheet
const cell = (v) => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return `"${s.replace(/"/g, '""')}"` }
export const toCsv = (head, rows) => [head, ...rows].map((r) => r.map(cell).join(',')).join('\r\n')

// BOOKINGS-FILTER-1: what a booking's balance means, the extra filters, and where a typed search looks.
export function balanceOf(r) {
  const b = r.balance_kobo
  if (b === null || b === undefined) return { kind: 'unknown', kobo: 0 }
  if (gone(r)) return b < 0 ? { kind: 'left', kobo: -b } : { kind: 'none', kobo: 0 }     // nothing is owed on a booking that never happened
  if (b > 0) return { kind: 'owes', kobo: b }
  return b < 0 ? { kind: 'left', kobo: -b } : { kind: 'paid', kobo: 0 }
}
export const PAYMENTS = [['all', 'All'], ['owes', 'Owing'], ['paid', 'Paid'], ['left', 'Money left']]
export const byPayment = (rows, pay) => (pay === 'all' ? rows : rows.filter((r) => balanceOf(r).kind === pay))
export const byType = (rows, type) => (type === 'all' ? rows : rows.filter((r) => r.type_name === type))
export const owingTotal = (rows) => rows.reduce((n, r) => { const b = balanceOf(r); return n + (b.kind === 'owes' ? b.kobo : 0) }, 0)
export function searchRows(rows, q) {
  const needle = String(q || '').trim().toLowerCase()
  if (!needle) return rows
  return rows.filter((r) => `${r.guest_name || ''} ${r.guest_phone || ''} ${r.unit_number || ''} ${String(r.id || '').slice(0, 8)}`.toLowerCase().includes(needle))
}
export const byStay = (rows, dir) => [...rows].sort((a, b) => dir * (String(a.check_in).localeCompare(String(b.check_in)) || String(a.guest_name).localeCompare(String(b.guest_name))))

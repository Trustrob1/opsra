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
// dir 1 = earliest first, -1 = latest first, 0 = today's arrivals, then upcoming (soonest first), then past (newest first)
const byName = (a, b) => String(a.guest_name).localeCompare(String(b.guest_name))
export function byStay(rows, dir, today = '') {
  const asc = (a, b) => String(a.check_in).localeCompare(String(b.check_in)) || byName(a, b)
  if (dir) return [...rows].sort((a, b) => dir * asc(a, b))
  const part = (r) => (r.check_in === today ? 0 : r.check_in > today ? 1 : 2)
  return [...rows].sort((a, b) => part(a) - part(b)
    || (part(a) === 2 ? String(b.check_in).localeCompare(String(a.check_in)) : String(a.check_in).localeCompare(String(b.check_in)))
    || String(a.start_at || '').localeCompare(String(b.start_at || '')) || byName(a, b))
}

// RES-UNIFY-1: one list for every status. The bookings list is joined with what Reserved rooms knows (state, bank transfer, hold),
// then filtered and grouped on the screen, so every status and every grouping answers to the same filters.
export const GROUP_FILTERS = [['any', 'Any booking'], ['in', 'In a group'], ['single', 'Single bookings']]
export const GROUP_BY = [['status', 'Status'], ['group', 'Booking group'], ['day', 'Arrival day'], ['none', 'None']]
export const byGroup = (rows, mode) => (mode === 'in' ? rows.filter((r) => r.group_id) : mode === 'single' ? rows.filter((r) => !r.group_id) : rows)
// `house` = spending-money transfers waiting for guests already in the hotel (ONLINE-TOPUP-1); they ride on the same `rv` so the row can show the badge and Confirm / Not received
export const mergeReserved = (rows, reserved, house) => { const m = new Map([...(house || []), ...(reserved || [])].map((x) => [x.id, x])); return rows.map((r) => ({ ...r, rv: m.get(r.id) || null })) }
export const isReserved = (r) => ['confirmed', 'held'].includes(r.status)
// "Needs you now": overdue, a guest says they paid by transfer, or a group hold ended with this room unpaid
export function needsYou(r, endedGroups) {
  if (!isReserved(r)) return false
  if (r.rv && (r.rv.needs_action || r.rv.state === 'overdue')) return true
  return !!(r.group_id && endedGroups && endedGroups.has(r.group_id) && balanceOf(r).kind === 'owes')
}
// which part of the Reserved list a room sits in
export function reservedPart(r, endedGroups) {
  if (needsYou(r, endedGroups)) return 'needs'
  if (r.rv) return r.rv.state === 'waiting' ? 'hold' : r.rv.state === 'unpaid' ? 'balance' : 'paid'
  return balanceOf(r).kind === 'owes' ? 'balance' : 'paid'
}
const PARTS = [['needs', 'Needs you now', 'bad'], ['hold', 'On hold', 'gray', 'waiting for payment'], ['balance', 'Balance due', 'gray', 'booked, money still owed'], ['paid', 'Paid in full', 'gray'],
  ['house', 'In house', 'gray'], ['done', 'Checked out', 'gray'], ['off', 'Cancelled or no-show', 'gray']]
const dayKey = (r) => String(r.check_in || '')
/** The list cut into titled sections. mode: status | group | day | none. ctx: { groups: Map id -> group, ended: Set, day: (iso) => label }. */
export function sectionsOf(rows, mode, ctx = {}) {
  const ended = ctx.ended || new Set()
  if (mode === 'none') return rows.length ? [{ key: 'all', title: '', rows }] : []
  if (mode === 'status') {
    const part = (r) => (isReserved(r) ? reservedPart(r, ended) : r.status === 'checked_in' ? 'house' : r.status === 'checked_out' ? 'done' : 'off')
    return PARTS.map(([key, title, tone, note]) => ({ key, title, tone, note, rows: rows.filter((r) => part(r) === key) })).filter((s) => s.rows.length)
  }
  if (mode === 'day') {
    const days = [...new Set(rows.map(dayKey))].sort()
    return days.map((d) => ({ key: d, title: ctx.day ? ctx.day(d) : d, rows: rows.filter((r) => dayKey(r) === d) }))
  }
  const ids = [...new Set(rows.filter((r) => r.group_id).map((r) => r.group_id))]
  const out = ids.map((id) => ({ key: id, group: (ctx.groups && ctx.groups.get(id)) || { id, name: 'Group booking' }, rows: rows.filter((r) => r.group_id === id) }))
  out.sort((a, b) => (ended.has(b.key) ? 1 : 0) - (ended.has(a.key) ? 1 : 0) || String(a.rows[0].check_in).localeCompare(String(b.rows[0].check_in)))
  const single = rows.filter((r) => !r.group_id)
  return single.length ? [...out, { key: 'single', title: 'Single bookings', rows: single }] : out
}
// the tick boxes of one section: all ticked, some ticked, or none
export const pickState = (ids, picked) => { const n = ids.filter((i) => picked.includes(i)).length; return n === 0 ? 'none' : n === ids.length ? 'all' : 'some' }

// RES-UNIFY-2: the four summary cards above the list. They add up the rows on screen, whatever the filters.
// [label, value, kind (n = number, kobo = money), tone (bad = red when above zero, good = green when above zero), tap (the filter a tap sets)]
const sumNights = (rows) => rows.reduce((n, r) => n + (r.nights || 0), 0)
export function summaryOf(status, rows, ended) {
  const owing = owingTotal(rows)
  const money = (label, value, tone, tap) => [label, value, 'kobo', tone, tap]
  const num = (label, value, tone, tap) => [label, value, 'n', tone, tap]
  if (status === 'waiting') return [num('Rooms reserved', rows.length), num('Need you now', rows.filter((r) => needsYou(r, ended)).length, 'bad', 'needs'),
    num('On hold', rows.filter((r) => reservedPart(r, ended) === 'hold').length), money('Still owed', owing, 'bad', 'owes')]
  if (status === 'house') return [num('Rooms in house', rows.length), num('Room nights', roomNights(rows)), money('Room total', roomTotal(rows)), money('Still owing', owing, 'bad', 'owes')]
  if (status === 'done') return [num('Checked out', rows.length), num('Room nights', roomNights(rows)), money('Room total', roomTotal(rows)), money('Left owing', owing, 'bad', 'owes')]
  if (status === 'off') return [num('Cancelled', rows.length), num('Of which no-shows', rows.filter((r) => r.status === 'no_show').length), num('Room nights freed', sumNights(rows)),
    money('Money left on bills', rows.reduce((n, r) => { const b = balanceOf(r); return n + (b.kind === 'left' ? b.kobo : 0) }, 0), 'good', 'left')]
  return [num('Bookings', rows.length), num('Room nights', roomNights(rows)), money('Room total', roomTotal(rows)), money('Still owing', owing, 'bad', 'owes')]
}

// PAYPAGE-1: what reception should know when the room link did not go out at check-in ('' when it was sent or nothing to say)
export const roomLinkNote = (why) => ({
  no_email: 'No room link sent: there is no email on this booking. Hand the guest the QR card for the room.',
  failed: 'The room link email did not go out. Hand the guest the QR card for the room.',
  off: 'Room link emails are switched off for this hotel. Hand the guest the QR card for the room.',
  plan: 'Room link emails are not part of this hotel\'s plan. Hand the guest the QR card for the room.',
}[why] || '')

// ROOMPIN-1: what reception should know about the room PIN after a check-in ('' when nothing needs doing)
export const roomPinNote = (state) => ({
  none: 'This booking has no room PIN and no email to send one to. Open "Room PIN" on this booking and make one to show once, then hand the guest the printed slip.',
}[state] || '')

// REBOOK-1: what a new booking takes from an old one. A name the system filled in for an unnamed guest is not copied.
export const guestFrom = (r) => ({
  guest_name: r?.guest_name && r.guest_name !== 'Short-stay guest' ? r.guest_name : '', guest_phone: r?.guest_phone || '', guest_email: r?.guest_email || '',
  id_type: r?.guest_id_type || '', id_number: r?.guest_id_number || '', adults: r?.adults || 1, children: r?.children || 0,
})

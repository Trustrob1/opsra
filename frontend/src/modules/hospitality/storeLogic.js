// STOREREQ-1: small helpers for the store request screens (no screens here, so they can be tested).
import { UNIT_CHOICES } from './stockUnits.js'

export const STATUS = {
  waiting: ['Waiting', '#E8F0FE', '#1D4ED8'],
  given: ['Given', '#E7F6EC', '#17653A'],
  part: ['Part given', '#FFF4DB', '#8A5A00'],
  declined: ['Declined', '#FDECEC', '#9B1C1C'],
  cancelled: ['Cancelled', '#EEF0F4', '#5B6270'],
  on_way: ['On the way', '#FFF4DB', '#8A5A00'],
}

export const chipOf = (l) => (l.on_way ? 'on_way' : l.status)

// STORE-RECEIVE-1: what a movement row shows as its state.
export const moveStatus = (r) => ({ on_way: STATUS.on_way, received: ['Received', '#E7F6EC', '#17653A'], short: ['Short', '#FDECEC', '#9B1C1C'], returned: ['Returned', '#EEF0F4', '#5B6270'] }[r.status] || STATUS.on_way)

// The counting screen: what was typed for each sent line, and whether it can be received.
export function countRows(lines, got, why) {
  const rows = lines.map((l) => {
    const [full, shownUnit] = natural(l.sent, l.unit)
    const typed = got[l.line_id]
    const blank = typed === '' || typed === undefined
    return { ...l, full, shownUnit, blank, short: !blank && Number(typed) < Number(full), over: !blank && Number(typed) > Number(full) }
  })
  const short = rows.some((r) => r.short)
  return { rows, short, over: rows.some((r) => r.over), ready: rows.every((r) => !r.blank) && (!short || !!String(why || '').trim()) }
}

// The units an item can be asked for in: its pack first (when it has one), then its own units.
export const unitsFor = (item) => [...(item.pack_size ? [['pack', item.pack_name || 'pack']] : []), ...(UNIT_CHOICES[item.unit] || UNIT_CHOICES.pcs)]

// An amount in the smallest unit (g, ml, pieces) as a number to type and the unit to show it in: 2500 g -> ['2.5', 'kg'].
export function natural(n, unit) {
  const v = Number(n) || 0
  if (unit === 'g' && v >= 1000) return [String(Math.round(v) / 1000), 'kg']
  if (unit === 'ml' && v >= 1000) return [String(Math.round(v) / 1000), 'l']
  return [String(Math.round(v)), unit]
}

export const answerText = (l) => {
  if (l.received_label) return `Received ${l.received_label}${l.short && l.short_reason ? ` (${l.short_reason})` : ''}`
  if (l.on_way) return `Sent ${l.given_label}${l.answered_by ? ` by ${l.answered_by}` : ''}, not yet counted`
  if (l.status === 'given') return `Given ${l.given_label}${l.answered_by ? ` by ${l.answered_by}` : ''}`
  if (l.status === 'part') return `Given ${l.given_label} of ${l.asked_label}${l.answered_by ? ` by ${l.answered_by}` : ''}`
  if (l.status === 'declined') return `Declined${l.reason ? `: ${l.reason}` : ''}`
  if (l.status === 'cancelled') return `Cancelled${l.answered_by ? ` by ${l.answered_by}` : ''}`
  return 'Waiting for the store'
}

// Lines of one request together, newest request first (the server already sends them in that order).
export function byRequest(items) {
  const order = []
  const map = {}
  items.forEach((l) => { if (!map[l.request_id]) { map[l.request_id] = { id: l.request_id, place: l.place, asked_by: l.asked_by, asked_at: l.asked_at, note: l.note, lines: [] }; order.push(l.request_id) } map[l.request_id].lines.push(l) })
  return order.map((id) => map[id])
}

// How much the storekeeper can give at once: what was asked, but never more than the store holds.
export const giveMost = (l) => (l.main_has === null || l.main_has === undefined ? l.asked : Math.max(0, Math.min(l.asked, l.main_has)))

export const when = (v) => { const t = new Date(v); return Number.isNaN(t.getTime()) ? '' : t.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) }

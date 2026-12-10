// MB-UI-1: the sums and sorting behind Housekeeping > Mini-bar and Problems (kept apart so they can be tested).
export const KINDS = { damaged: 'Damaged', missing: 'Missing', maintenance: 'Needs repair' }
export const OLD_AFTER_DAYS = 3

/** How long a problem has been open, and whether that is long enough to show in red. */
export function ageOf(from, now = Date.now()) {
  const hours = Math.floor(Math.max(0, now - new Date(from).getTime()) / 3600000)
  if (!Number.isFinite(hours)) return { text: '', old: false }
  if (hours < 1) return { text: 'Just now', old: false }
  if (hours < 24) return { text: `${hours} hour${hours === 1 ? '' : 's'}`, old: false }
  const days = Math.floor(hours / 24)
  return { text: `${days} day${days === 1 ? '' : 's'}`, old: days > OLD_AFTER_DAYS }
}

/** empty = nothing was ever put in; short = some items are below what the room should hold; full. */
export const stockState = (r) => (!r.stocked ? 'empty' : r.needs_restock ? 'short' : 'full')
export const shortItems = (r) => r.items.filter((i) => (i.qty ?? 0) < i.par).map((i) => `${i.par - (i.qty ?? 0)} ${i.label}`)

export const MB_FILTERS = [
  ['all', 'All rooms', () => true],
  ['short', 'Needs restock', (r) => stockState(r) === 'short'],
  ['empty', 'Not stocked', (r) => stockState(r) === 'empty'],
  ['full', 'Full', (r) => stockState(r) === 'full'],
  ['guest', 'Guest in room', (r) => Boolean(r.guest_name)],
]

/** The list in the order someone should work through it. */
export function groupRooms(rooms) {
  const pick = (test) => rooms.filter(test)
  return [
    ['short', 'Needs restock', pick((r) => stockState(r) === 'short')],
    ['guest', 'Guest in room, not stocked', pick((r) => stockState(r) === 'empty' && r.guest_name)],
    ['empty', 'Not stocked', pick((r) => stockState(r) === 'empty' && !r.guest_name)],
    ['full', 'Full', pick((r) => stockState(r) === 'full')],
  ].filter(([, , list]) => list.length)
}

/** Stocking every unstocked room at once: which rooms the bar can fill completely (guests first) and what is short. */
export function stockPlan(rooms, items) {
  const todo = rooms.filter((r) => stockState(r) === 'empty').sort((a, b) => Number(Boolean(b.guest_name)) - Number(Boolean(a.guest_name)))
  const left = Object.fromEntries(items.map((i) => [i.product_id, i.in_bar ?? 0]))
  const needed = Object.fromEntries(items.map((i) => [i.product_id, 0]))
  const fill = []
  for (const room of todo) {
    const want = room.items.map((i) => [i.product_id, Math.max(0, i.par - (i.qty ?? 0))])
    want.forEach(([id, n]) => { needed[id] = (needed[id] || 0) + n })
    if (want.every(([id, n]) => n <= (left[id] ?? 0))) { want.forEach(([id, n]) => { left[id] -= n }); fill.push(room) }
  }
  return { todo, fill, lines: items.map((i) => ({ product_id: i.product_id, label: i.label, needed: needed[i.product_id], in_bar: i.in_bar ?? 0, short: needed[i.product_id] > (i.in_bar ?? 0) })) }
}

/** What a count would charge: items gone from the room times what the guest pays. */
export const countCharge = (room, counts, prices) => room.items
  .filter((i) => i.qty !== null && i.qty !== undefined)
  .reduce((n, i) => n + Math.max(0, i.qty - Number(counts[i.product_id] ?? i.qty)) * (prices[i.product_id] || 0), 0)

export const searchRooms = (rooms, q) => {
  const t = q.trim().toLowerCase()
  return t ? rooms.filter((r) => `${r.number} ${r.guest_name || ''}`.toLowerCase().includes(t)) : rooms
}
export const searchIssues = (rows, q) => {
  const t = q.trim().toLowerCase()
  return t ? rows.filter((r) => `${r.unit_number} ${r.title} ${r.details || ''} ${KINDS[r.kind] || ''}`.toLowerCase().includes(t)) : rows
}

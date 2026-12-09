/** HK-VIEW-1 - the rules behind the supervisor's list and map: which rooms are in which queue, floors, and sharing rooms out. */
export const BUCKETS = [
  ['arrivals', 'For arrivals', (u) => u.arrival_today],
  ['toclean', 'To clean', (u) => u.hk_status === 'dirty' || u.hk_status === 'cleaning'],
  ['inspect', 'To inspect', (u) => u.hk_status === 'inspect'],
  ['leaving', 'Leaving today', (u) => u.due_out_today],
  ['stay', 'Stayovers', (u) => u.occupied && !u.due_out_today],
  ['ready', 'Ready', (u) => u.hk_status === 'clean' && !u.occupied],
  ['oos', 'Out of service', (u) => u.hk_status === 'out_of_service'],
]
export const inBucket = (key, u) => BUCKETS.find(([k]) => k === key)[2](u)

/** Only a room with cleaning waiting (or under way) can be given to someone. */
export const assignable = (u) => (u.task ? u.task.status === 'open' || u.task.status === 'cleaning' : u.hk_status === 'dirty')
export const unassigned = (u) => assignable(u) && !u.task?.assigned_to

const natural = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' })

/** The room's floor: the one set on the room, else read from a number like 304, else "Other rooms". */
export function floorOf(u) {
  if (u.floor) return String(u.floor)
  const m = String(u.number).match(/^\D*(\d{1,2})\d\d$/)
  return m ? `Floor ${m[1]}` : 'Other rooms'
}

/** [{floor, rooms}] in the hotel's own floor order, then by name. */
export function byFloor(units, order = []) {
  const map = new Map()
  units.forEach((u) => { const f = floorOf(u); if (!map.has(f)) map.set(f, []); map.get(f).push(u) })
  const pos = (f) => { const i = order.findIndex((x) => String(x).toLowerCase() === f.toLowerCase()); return i < 0 ? (f === 'Other rooms' ? 9999 : 999) : i }
  return [...map.entries()].sort(([a], [b]) => pos(a) - pos(b) || natural(a, b))
    .map(([floor, rooms]) => ({ floor, rooms: [...rooms].sort((x, y) => natural(x.number, y.number)) }))
}

/**
 * Share rooms among the people working today so everyone ends with about the same number waiting.
 * load: {personId: rooms already waiting for them, not counting the ones being shared}.
 * Each person gets neighbouring rooms (floor order), so they walk less. Returns [{unit_id, user_id}].
 */
export function shareEvenly(rooms, people, load = {}, order = []) {
  if (!rooms.length || !people.length) return []
  const sorted = byFloor(rooms, order).flatMap((f) => f.rooms)
  const total = people.map((id) => ({ id, n: load[id] || 0, take: 0 }))
  sorted.forEach(() => {
    const next = total.reduce((best, p) => (p.n < best.n ? p : best), total[0])
    next.n += 1; next.take += 1
  })
  const out = []
  let at = 0
  total.forEach((p) => { sorted.slice(at, at + p.take).forEach((u) => out.push({ unit_id: u.id, user_id: p.id })); at += p.take })
  return out
}

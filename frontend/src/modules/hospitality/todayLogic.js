// TODAY-3: how the Today screen sorts guests into Leaving, Arriving and Staying on (kept apart so it can be tested).
import { minutesOver } from './shortStayLogic.js'

export const SHOW_ALL_STAYING = 12      // up to this many staying guests are simply all listed

const owed = (r) => Number(r.balance_kobo) || 0
const BLOCKED = ['cleaning', 'occupied', 'out_of_service']
export const isBlocked = (r) => r.status === 'confirmed' && BLOCKED.includes(r.room_state)
export const isReady = (r) => r.status === 'confirmed' && r.room_state === 'ready'
// SHORT-STAY-2: a short stay is overdue by the clock, a night stay by the date
export const isOverdue = (r, today) => (r.kind === 'hours' ? minutesOver(r) > 0 : r.check_out < today)

const byRoom = (a, b) => String(a.unit_number || '').localeCompare(String(b.unit_number || ''), undefined, { numeric: true })
const unpaidFirst = (a, b) => owed(b) - owed(a) || byRoom(a, b)

export function floorsOf(board) {
  const all = [...board.arrivals, ...board.departures, ...(board.staying || [])].map((r) => r.floor).filter(Boolean)
  return [...new Set(all)].sort((a, b) => String(a).localeCompare(String(b), undefined, { numeric: true }))
}

const onFloor = (rows, floor) => (floor ? rows.filter((r) => r.floor === floor) : rows)

// Short stays in the house have their own list at the top: the one ending soonest (or longest over) first
const nightOnly = (rows) => rows.filter((r) => r.kind !== 'hours')
export function shortStays(board, floor = '') {
  const rows = onFloor([...board.departures, ...(board.staying || [])], floor).filter((r) => r.kind === 'hours')
  return rows.sort((a, b) => String(a.end_at || '').localeCompare(String(b.end_at || '')) || byRoom(a, b))
}

export function leaving(board, floor = '', filter = 'all') {
  const rows = nightOnly(onFloor(board.departures, floor))
  const test = { all: () => true, overdue: (r) => isOverdue(r, board.date), owing: (r) => owed(r) > 0, paid: (r) => r.balance_kobo === 0 }
  const shown = rows.filter(test[filter] || test.all)
  return {
    count: rows.length,
    filters: [['all', 'All', rows.length], ['overdue', 'Overdue', rows.filter(test.overdue).length], ['owing', 'Owing', rows.filter(test.owing).length], ['paid', 'Paid', rows.filter(test.paid).length]],
    needs: shown.filter(test.overdue).sort((a, b) => String(a.check_out).localeCompare(String(b.check_out)) || byRoom(a, b)),
    rest: shown.filter((r) => !test.overdue(r)).sort(byRoom),
  }
}

/** lateIds: guests the late-arrivals list already holds; they are counted there, not here. */
export function arriving(board, lateIds = [], floor = '', filter = 'all') {
  const late = new Set(lateIds.map(String))
  const rows = onFloor(board.arrivals, floor).filter((r) => !late.has(String(r.id)))
  const test = { all: () => true, blocked: isBlocked, ready: isReady, owing: (r) => owed(r) > 0 }
  const shown = rows.filter(test[filter] || test.all)
  const groups = []
  let loose = shown
  if (filter === 'all') {                     // two or more rooms of one group show as one line
    const found = new Map()
    for (const r of shown) if (r.group_id) found.set(r.group_id, [...(found.get(r.group_id) || []), r])
    for (const [id, members] of found) {
      if (members.length < 2) continue
      members.sort(byRoom)
      groups.push({ id, name: members.find((m) => m.group_name)?.group_name || members[0].guest_name, members, ready: members.filter(isReady), blocked: members.filter(isBlocked).length })
    }
    const grouped = new Set(groups.map((g) => g.id))
    loose = shown.filter((r) => !grouped.has(r.group_id))
  }
  return {
    count: rows.length,
    ready: rows.filter(isReady).length,
    filters: [['all', 'All', rows.length], ['blocked', 'Blocked', rows.filter(isBlocked).length], ['ready', 'Ready', rows.filter(isReady).length], ['owing', 'Owing', rows.filter(test.owing).length]],
    needs: loose.filter(isBlocked).sort(byRoom),
    groups: groups.sort((a, b) => b.members.length - a.members.length),
    rest: loose.filter((r) => !isBlocked(r)).sort(byRoom),
  }
}

export function staying(board, floor = '', filter = '') {
  const rows = nightOnly(onFloor(board.staying || [], floor))
  const owing = rows.filter((r) => owed(r) > 0)
  const active = filter || (rows.length <= SHOW_ALL_STAYING || owing.length === 0 ? 'all' : 'owing')
  const shown = (active === 'owing' ? owing : rows).slice().sort(unpaidFirst)
  return { count: rows.length, owing: owing.length, active, filters: [['owing', 'Owing', owing.length], ['all', 'All', rows.length]], rows: shown, hidden: rows.length - shown.length }
}

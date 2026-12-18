// LIVE-1 / KITCHEN-MERGE-1: the words and sums for the Kitchen & bar board. No React here, so it can be tested alone.

export const STAGES = [['in_kitchen', 'Waiting'], ['preparing', 'Preparing'], ['ready', 'Ready to serve']]
export const STAGE_WORD = { in_kitchen: 'Waiting', preparing: 'Preparing', ready: 'Ready', served: 'Served' }
/** What pressing the button on an item does: [next status, label]. Ready items wait for the waiter, so there is no button for them. */
export const NEXT = { sent: ['preparing', 'Start'], preparing: ['ready', 'Ready'] }
export const PLACE_WORD = { kitchen: 'Kitchen', bar: 'Bar' }

/** "3 min", "1 h 5 min" */
export const waitText = (m) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`)

/** Where an order goes: "Table 4", "Room 12", or the outlet. */
export const whereText = (o, outlets = {}) => (o.room_number ? `Room ${o.room_number}` : o.table_name ? `Table ${o.table_name}` : outlets[o.outlet] || 'Order')

/** The items still to be served, as one line: "2 Jollof rice, 1 Grilled fish". */
export const itemsText = (o) => o.lines.filter((l) => l.status !== 'served').map((l) => `${l.quantity} ${l.name}`).join(', ')

/** "Kitchen", "Bar", "Kitchen + Bar" */
export const placesText = (o) => o.places.map((p) => PLACE_WORD[p]).join(' + ')

/** Orders to show: only the chosen stage (empty = every stage) and only those that match the words typed (table, room, number, guest, dish). */
export function shown(orders, stage, q) {
  const word = (q || '').trim().toLowerCase()
  return orders.filter((o) => (!stage || o.stage === stage)
    && (!word || [o.number, o.table_name, o.room_number, o.guest_name, o.taken_by, ...o.lines.map((l) => l.name)].filter(Boolean).join(' ').toLowerCase().includes(word)))
}

/** Ids of orders that are late now but were not the last time we looked. The first look (prev = null) never counts. */
export function newlyLate(prev, orders) {
  if (!prev) return []
  return orders.filter((o) => o.late && !prev.has(o.order_id)).map((o) => o.order_id)
}

export const lateIds = (orders) => new Set(orders.filter((o) => o.late).map((o) => o.order_id))

/** Counts for what is on screen (after the stage and search choices are not applied: the tiles show the whole board). */
export const tiles = (c) => [['Waiting', c.in_kitchen], ['Preparing', c.preparing], ['Ready', c.ready], ['Late', c.late, 'late'], ['Average wait', waitText(c.average_wait)]]

const STATION_KEY = (s) => `${s.place}:${s.point_id || 'main'}`
/** The station buttons: All, then each kitchen and bar. With only the main kitchen and bar they read just Kitchen and Bar. */
export function stationPills(stations) {
  const list = stations || []
  const plain = list.length <= 2
  return [{ key: 'all', label: 'All', place: 'all', pointId: null }, ...list.map((s) => ({ key: STATION_KEY(s), label: plain ? PLACE_WORD[s.place] : s.name, place: s.place, pointId: s.point_id ? String(s.point_id) : 'main' }))]
}

/** The items of an order to show on the board: still to serve, and only the ones of the chosen station. */
export function openLines(o, pill) {
  return o.lines.filter((l) => l.status !== 'served' && (!pill || pill.place === 'all' || (l.place === pill.place && (l.point_id || 'main') === pill.pointId)))
}

const hhmm = (iso) => (iso ? new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Lagos' }) : '')

/** KITCHEN-PROGRESS-1: how far an order has got, for managers. Counts the items of the chosen station (served ones too), not the ones that need no cooking. */
export function progress(o, pill) {
  const mine = o.lines.filter((l) => !pill || pill.place === 'all' || (l.place === pill.place && (l.point_id || 'main') === pill.pointId))
  const total = mine.length
  const done = mine.filter((l) => l.status === 'ready' || l.status === 'served').length
  const begun = mine.filter((l) => l.status !== 'sent')
  const first = begun.map((l) => l.started_at).filter(Boolean).sort()[0] || null
  let label = 'Not started'
  if (total && done === total) label = 'All ready'
  else if (begun.length) label = first ? `Started ${hhmm(first)}` : 'Started'
  return { total, done, started: begun.length, label, stuck: !!o.late && begun.length === 0 }
}

/** One item's story, oldest first: [title, detail] pairs. now is a Date (so it can be tested). */
export function itemSteps(l, now = new Date()) {
  const steps = []
  if (l.sent_at) steps.push(['Sent', hhmm(l.sent_at)])
  const started = l.started_at ? ['Started', [l.started_by && `by ${l.started_by}`, hhmm(l.started_at)].filter(Boolean).join(' · ')] : null
  if (started) steps.push(started)
  else if (l.status === 'preparing' || l.status === 'ready' || l.status === 'served') steps.push(['Started', 'time not recorded'])
  if (l.status === 'sent') steps.push(['Not started yet', l.sent_at ? `waiting ${waitText(Math.max(0, Math.floor((now - new Date(l.sent_at)) / 60000)))}` : ''])
  if (l.ready_at) {
    const took = l.started_at ? Math.max(0, Math.round((new Date(l.ready_at) - new Date(l.started_at)) / 60000)) : null
    steps.push(['Ready', [l.ready_by && `by ${l.ready_by}`, hhmm(l.ready_at), took !== null && `${took} min to prepare`].filter(Boolean).join(' · ')])
  }
  if (l.served_at) steps.push(['Served', hhmm(l.served_at)])
  return steps
}

/** A short line under an item on the board card: who started it, and who finished it. */
export const lineSub = (l) => [l.started_by && l.status !== 'sent' && `Started ${hhmm(l.started_at)} by ${l.started_by}`, l.status === 'ready' && l.ready_at && `Ready ${hhmm(l.ready_at)}`].filter(Boolean).join(' · ')

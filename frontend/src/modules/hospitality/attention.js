// DASH-2: what Home puts under "Needs your attention", in order of urgency (kept apart so it can be tested).
const ORDER = { overstay: 0, approval: 0.5, owing: 1, stock: 3, no_recipe: 4, minibar: 5 }
const GROUP = { overstay: 'rooms', minibar: 'rooms', approval: 'approvals', owing: 'money', stock: 'money', no_recipe: 'stock' }
const GO = {
  overstay: ['hosp-res', { tab: 'today' }, 'Open departures'],
  approval: ['hosp-res', { tab: 'today' }, 'Review'],
  owing: ['hosp-res', { tab: 'rooms', filter: 'owing' }, 'See who owes'],
  stock: ['hosp-stock', null, 'Check stock'],
  no_recipe: ['hosp-rb', null, 'Open menu'],
  minibar: ['hosp-hk', null, 'Open mini-bar'],
}

export function attention(d, money, day) {
  const all = d.needs_decision || []
  const dishes = all.filter((n) => n.kind === 'no_recipe' && n.name)          // ALERTS-1: many of the same kind become one row
  const grouped = dishes.length > 1
  const out = all.filter((n) => !(grouped && dishes.includes(n))).map((n) => {
    const [go, params, action] = GO[n.kind] || GO.stock
    const id = n.kind === 'stock' && n.product_id ? `${n.product_id}-${n.day}` : n.kind === 'approval' && n.what ? n.what : n.kind === 'no_recipe' && n.menu_item_id ? n.menu_item_id : String(n.text).replace(/\d+/g, '#')
    return { key: `${n.kind}-${id}`, group: GROUP[n.kind] || 'stock', size: n.size || 0, rank: ORDER[n.kind] ?? 6, text: n.text, go, params, action, debt: n.kind === 'owing' }
  })
  if (grouped) {
    const by = new Map()
    for (const n of dishes) by.set(n.name, (by.get(n.name) || 0) + (n.size || 0))
    const [go, params, action] = GO.no_recipe
    out.push({
      key: 'no_recipe', group: 'stock', rank: ORDER.no_recipe, go, params, action, size: [...by.values()].reduce((t, q) => t + q, 0),
      text: by.size === 1 ? `${[...by.keys()][0]} sold without a recipe, so stock was not reduced.` : `${by.size} dishes sold without a recipe, so stock was not reduced.`,
      sub: [...by].map(([name, q]) => `${name} ×${q}`).join(' · '),
    })
  }
  for (const x of d.left_owing || []) {
    out.push({
      key: `left-${x.reservation_id}`, group: 'money', size: x.balance_kobo || 0, rank: 2, debt: true, go: 'hosp-res', params: { tab: 'today', open: x.reservation_id }, action: 'Open bill',
      text: `${x.guest_name} left owing${x.balance_kobo != null ? ` ${money(x.balance_kobo)}` : ' money'}${x.room ? ` (room ${x.room})` : ''}.`,
      sub: [x.allowed_by && `Allowed by ${x.allowed_by}`, x.at && day(String(x.at).slice(0, 10)), x.reason].filter(Boolean).join(' · '),
    })
  }
  for (const x of (d.arrivals || []).filter((a) => a.status === 'confirmed' || a.status === 'held')) {   // CHECKIN-ASK-1
    out.push({
      key: `arrive-${x.reservation_id}`, group: 'rooms', size: 1, rank: 0.2, sticky: true, go: 'hosp-res', params: { tab: 'today', open: x.reservation_id }, action: 'Check in',
      text: `${x.guest_name} is booked for today, not checked in.`,
      sub: x.room ? `Room ${String(x.room).replace(/^room\s+/i, '')}` : '',
    })
  }
  const long = d.long_stays || {}                            // LONG-STAY-1
  const open = (x) => ({ go: 'hosp-res', params: { tab: 'today', open: x.reservation_id } })
  for (const x of long.waiting || []) {
    out.push({ key: `long-ok-${x.reservation_id}`, group: 'approvals', size: 1, rank: 0.4, sticky: true, ...open(x), action: 'Review', text: `Approve a long stay for ${x.guest_name}${x.room ? ` (room ${x.room})` : ''}.`, sub: 'No end date' })
  }
  for (const x of long.running_out || []) {
    const owes = x.owed_kobo > 0
    out.push({
      key: `long-due-${x.reservation_id}-${x.paid_up_to}`, group: 'money', size: x.owed_kobo || 0, rank: owes ? 0.8 : 2.5, debt: owes, ...open(x), action: 'Take payment',
      text: owes ? `${x.guest_name} is ${x.nights_behind || 1} night${(x.nights_behind || 1) === 1 ? '' : 's'} behind, ${money(x.owed_kobo)} owed.`
        : x.days_left > 0 ? `${x.guest_name}’s money runs out in ${x.days_left} day${x.days_left === 1 ? '' : 's'}.` : `${x.guest_name}’s money runs out today.`,
      sub: [x.room && `Room ${x.room}`, 'Long stay', `paid up to ${day(x.paid_up_to)}`].filter(Boolean).join(' · '),
    })
  }
  const back = d.money_to_return || []                       // LEDGER-1: gone or cancelled, and the hotel still holds money
  for (const x of back.slice(0, 5)) {
    out.push({
      // REFUND-1: stays until the refund is recorded (no hiding), and goes straight to it
      key: `back-${x.reservation_id}`, group: 'money', size: x.held_kobo || 0, rank: -1, sticky: true, debt: true, go: 'hosp-refunds', params: { open: x.reservation_id }, action: 'Send refund',
      text: x.held_kobo != null ? `Send ${money(x.held_kobo)} to ${x.guest_name}` : `Send a refund to ${x.guest_name}`,
      sub: [x.room ? `Refund for room ${x.room}` : 'Refund', `${x.status === 'checked_out' ? 'checked out' : x.status === 'no_show' ? 'no-show' : 'cancelled'}${x.ended ? ` ${day(String(x.ended).slice(0, 10))}` : ''}`, x.asked_by && `asked by ${x.asked_by}`].filter(Boolean).join(' · '),
    })
  }
  if (back.length > 5) {
    out.push({ key: 'back-more', group: 'money', size: back.length, rank: -0.9, sticky: true, go: 'hosp-refunds', params: null, action: 'Open refunds', text: `And ${back.length - 5} more refund${back.length - 5 === 1 ? '' : 's'} to send.` })
  }
  const items = d.stock?.items || []
  const total = (d.stock?.out || 0) + (d.stock?.expiring || 0)
  if (total > 0) {
    out.push({
      key: 'stock-alerts', group: 'stock', size: total, rank: 7, go: 'hosp-stock', params: null, action: 'Open stock',
      text: `${d.stock.out} item${d.stock.out === 1 ? '' : 's'} out of stock, ${d.stock.expiring} expiring this week.`,
      sub: items.map((s) => s.label).filter(Boolean).slice(0, 4).join(', '),
    })
  }
  return out.sort((a, b) => a.rank - b.rank)
}

// DASH-2: what Home puts under "Needs your attention", in order of urgency (kept apart so it can be tested).
const ORDER = { overstay: 0, approval: 0.5, owing: 1, stock: 3, no_recipe: 4, minibar: 5 }
const GO = {
  overstay: ['hosp-res', { tab: 'today' }, 'Open departures'],
  approval: ['hosp-res', { tab: 'today' }, 'Review'],
  owing: ['hosp-res', { tab: 'rooms', filter: 'owing' }, 'See who owes'],
  stock: ['hosp-rb', null, 'Check stock'],
  no_recipe: ['hosp-rb', null, 'Open menu'],
  minibar: ['hosp-hk', null, 'Open mini-bar'],
}

export function attention(d, money, day) {
  const out = (d.needs_decision || []).map((n, i) => {
    const [go, params, action] = GO[n.kind] || GO.stock
    return { key: `${n.kind}-${i}`, rank: ORDER[n.kind] ?? 6, text: n.text, go, params, action, debt: n.kind === 'owing' }
  })
  for (const x of d.left_owing || []) {
    out.push({
      key: `left-${x.reservation_id}`, rank: 2, debt: true, go: 'hosp-res', params: { tab: 'today', open: x.reservation_id }, action: 'Open bill',
      text: `${x.guest_name} left owing${x.balance_kobo != null ? ` ${money(x.balance_kobo)}` : ' money'}${x.room ? ` (room ${x.room})` : ''}.`,
      sub: [x.allowed_by && `Allowed by ${x.allowed_by}`, x.at && day(String(x.at).slice(0, 10)), x.reason].filter(Boolean).join(' · '),
    })
  }
  const back = d.money_to_return || []                       // LEDGER-1: gone or cancelled, and the hotel still holds money
  for (const x of back.slice(0, 5)) {
    out.push({
      key: `back-${x.reservation_id}`, rank: 2.5, go: 'hosp-res', params: { tab: 'today', open: x.reservation_id }, action: 'Open bill',
      text: `${x.held_kobo != null ? `${money(x.held_kobo)} to return to` : 'Money to return to'} ${x.guest_name}${x.room ? ` (room ${x.room})` : ''}.`,
      sub: [x.status === 'checked_out' ? 'Checked out' : x.status === 'no_show' ? 'No-show' : 'Cancelled', x.ended && day(String(x.ended).slice(0, 10))].filter(Boolean).join(' · '),
    })
  }
  if (back.length > 5) {
    out.push({ key: 'back-more', rank: 2.6, go: 'hosp-res', params: { tab: 'bookings' }, action: 'Open bookings', text: `And ${back.length - 5} more booking${back.length - 5 === 1 ? '' : 's'} with money to return.` })
  }
  const items = d.stock?.items || []
  const total = (d.stock?.out || 0) + (d.stock?.expiring || 0)
  if (total > 0) {
    out.push({
      key: 'stock-alerts', rank: 7, go: 'hosp-rb', params: null, action: 'Open stock',
      text: `${d.stock.out} item${d.stock.out === 1 ? '' : 's'} out of stock, ${d.stock.expiring} expiring this week.`,
      sub: items.map((s) => s.label).filter(Boolean).slice(0, 4).join(', '),
    })
  }
  return out.sort((a, b) => a.rank - b.rank)
}

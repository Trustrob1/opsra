// DASH-2: what Home puts under "Needs your attention", in order of urgency (kept apart so it can be tested).
const ORDER = { overstay: 0, owing: 1, stock: 3, no_recipe: 4, minibar: 5 }
const GO = {
  overstay: ['hosp-res', { tab: 'today' }, 'Open departures'],
  owing: ['hosp-res', { tab: 'rooms', filter: 'owing' }, 'See who owes'],
  stock: ['hosp-rb', null, 'Check stock'],
  no_recipe: ['hosp-rb', null, 'Open menu'],
  minibar: ['hosp-hk', null, 'Open mini-bar'],
}

export function attention(d, money, day) {
  const out = (d.needs_decision || []).map((n, i) => {
    const [go, params, action] = GO[n.kind] || GO.stock
    return { key: `${n.kind}-${i}`, rank: ORDER[n.kind] ?? 6, text: n.text, go, params, action }
  })
  for (const x of d.left_owing || []) {
    out.push({
      key: `left-${x.reservation_id}`, rank: 2, go: 'hosp-res', params: { tab: 'today', open: x.reservation_id }, action: 'Open bill',
      text: `${x.guest_name} left owing${x.balance_kobo != null ? ` ${money(x.balance_kobo)}` : ' money'}${x.room ? ` (room ${x.room})` : ''}.`,
      sub: [x.allowed_by && `Allowed by ${x.allowed_by}`, x.at && day(String(x.at).slice(0, 10)), x.reason].filter(Boolean).join(' · '),
    })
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

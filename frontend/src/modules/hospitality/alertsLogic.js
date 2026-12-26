// ALERTS-1: hiding a Home alert until tomorrow. It comes back the next day if still unsolved, and at once if it has grown.
export const SHOW_FIRST = 4
export const GROUPS = [['money', 'Money'], ['approvals', 'Approvals'], ['rooms', 'Rooms'], ['stock', 'Stock']]

export const isHidden = (item, hidden, today) => {
  const h = hidden?.[item.key]
  if (item.sticky) return false                       // REFUND-1: money owed to a guest cannot be hidden
  return !!h && h.day === today && (item.size || 0) <= h.size
}

export const hide = (hidden, item, today) => ({
  ...Object.fromEntries(Object.entries(hidden || {}).filter(([, h]) => h.day === today)),
  [item.key]: { day: today, size: item.size || 0 },
})

export function view(items, hidden, today, group = 'all', expanded = false) {
  const live = items.filter((x) => !isHidden(x, hidden, today))
  const chips = GROUPS.map(([id, label]) => ({ id, label, count: live.filter((x) => x.group === id).length })).filter((c) => c.count > 0)
  const active = chips.some((c) => c.id === group) ? group : 'all'
  const inGroup = active === 'all' ? live : live.filter((x) => x.group === active)
  const shown = expanded ? inGroup : inGroup.slice(0, SHOW_FIRST)
  return { total: live.length, hidden: items.length - live.length, chips, group: active, shown, more: inGroup.length - shown.length }
}

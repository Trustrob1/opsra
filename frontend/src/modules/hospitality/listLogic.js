// POS-2: plain logic behind the Restaurant & Bar lists (no React), so it can be tested with node.
const GREEN = '#12805C'

/** state -> [dot colour, word, text colour when it should stand out] */
export const STATE = {
  new: ['#E4A11B', 'Not sent'], kitchen: ['#98A2B3', 'Preparing'], sent: ['#98A2B3', 'Sent'], preparing: ['#E4A11B', 'Preparing'],
  ready: [GREEN, 'Ready', GREEN], served: [GREEN, 'Served'], pay: ['#D92D20', 'To pay'], paid: [GREEN, 'Paid'],
  charged: ['#2F6FED', 'On room bill'], void: ['#98A2B3', 'Cancelled'], empty: ['#D0D5DD', 'Empty'],
}

/** Page numbers to show: the first, the last and the ones around the current page; null stands for a gap. */
export function pageList(page, last) {
  const keep = new Set([1, last, page - 1, page, page + 1])
  if (page <= 3) [2, 3].forEach((n) => keep.add(n))
  if (page >= last - 2) [last - 2, last - 1].forEach((n) => keep.add(n))
  const out = []
  let before = 0
  for (const n of [...keep].filter((n) => n >= 1 && n <= last).sort((a, b) => a - b)) {
    if (n - before === 2) out.push(before + 1)
    else if (n - before > 2) out.push(null)
    out.push(n)
    before = n
  }
  return out
}

/** Stock list: filter by chip and search, then sort. */
export function stockShown(items, chip, q, sort) {
  const needle = q.trim().toLowerCase()
  const rows = items.filter((i) => (chip === 'consumable' ? i.kind === 'consumable'          // STOCK-IMPORT-1: the room supplies filter
    : i.kind !== 'consumable' && (chip === 'all' || (chip === 'low' ? i.low : i.kind === chip)))
    && (!needle || String(i.label || '').toLowerCase().includes(needle)))
  const name = (a, b) => String(a.label || '').localeCompare(String(b.label || ''), undefined, { sensitivity: 'base' })
  const by = {
    name,
    low: (a, b) => Number(!!b.low) - Number(!!a.low) || name(a, b),
    worth: (a, b) => (b.value || 0) - (a.value || 0) || name(a, b),
  }
  return rows.sort(by[sort] || name)
}

/** Cost is kept per gram or millilitre; show it per kg or litre. Returns [amount, unit word]. */
export function costShown(item) {
  if (item.cost_each === null || item.cost_each === undefined) return null
  if (item.unit === 'g') return [item.cost_each * 1000, 'kg']
  if (item.unit === 'ml') return [item.cost_each * 1000, 'L']
  return [item.cost_each, '']
}

/** A stored low level (in pieces, grams or ml) as what to show in the form: [number, unit]. */
export function lowShown(level, unit) {
  if (level === null || level === undefined) return ['', unit === 'g' ? 'kg' : unit === 'ml' ? 'l' : 'pcs']
  if (unit === 'pcs') return [String(level), 'pcs']
  if (level >= 1000) return [String(level / 1000), unit === 'g' ? 'kg' : 'l']
  return [String(level), unit]
}

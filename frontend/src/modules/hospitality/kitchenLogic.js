// KITCHEN-1: sums and words shared by the Prep tab, the menu's food cost and Add stock. No React here, so it can be tested alone.

export const HIGH_COST_PERCENT = 50   // a dish is flagged when its ingredients cost this much of the price, or more

const FACTOR = { portion: 1, pcs: 1, g: 1, kg: 1000, ml: 1, l: 1000 }

/** The unit a person works in for a prepared item: portions, or kg / L once there is that much, else g / ml. */
export const unitFor = (base, qty) => (base === 'pcs' ? 'portion' : base === 'g' ? (qty >= 1000 ? 'kg' : 'g') : qty >= 1000 ? 'l' : 'ml')
export const UNIT_TEXT = { portion: 'portions', pcs: 'pieces', g: 'g', kg: 'kg', ml: 'ml', l: 'litres' }
export const shownQty = (qty, unit) => String(Math.round((qty / FACTOR[unit]) * 1000) / 1000)
export const baseQty = (typed, unit) => Math.round((Number(typed) || 0) * FACTOR[unit])

/** "5 kg", "200 g", "14 portions", "1 pc" */
export function amount(qty, base, prepared) {
  if (qty === null || qty === undefined) return '—'
  if (base === 'g') return qty >= 1000 ? `${Math.round(qty) / 1000} kg` : `${qty} g`
  if (base === 'ml') return qty >= 1000 ? `${Math.round(qty) / 1000} L` : `${qty} ml`
  return prepared ? `${qty} portion${qty === 1 ? '' : 's'}` : `${qty} pc${qty === 1 ? '' : 's'}`
}

/** Cost of one stock unit -> what people read: [naira, per what] */
export const costPer = (each, base) => (each === null || each === undefined ? null
  : base === 'g' ? [each * 1000, 'kg'] : base === 'ml' ? [each * 1000, 'L'] : [each, ''])

/** The ingredients for so many batches, with what is short. */
export function needs(item, batches) {
  const lines = item.lines.map((l) => ({ ...l, need: l.quantity * batches, short: l.in_stock < l.quantity * batches,
    cost: l.cost === null || l.cost === undefined ? l.cost : l.cost * batches }))
  const known = lines.every((l) => l.cost !== null && l.cost !== undefined)
  return { lines, short: lines.filter((l) => l.short).map((l) => l.label), total: known ? lines.reduce((n, l) => n + l.cost, 0) : null }
}

export const listed = (names) => (names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`)

export const PREP_CHIPS = [['all', 'All'], ['low', 'Running low'], ['today', 'Use today'], ['past', 'Past date']]
export function prepShown(items, chip, q) {
  const word = q.trim().toLowerCase()
  return items.filter((i) => (chip === 'all' || (chip === 'low' ? i.is_low : i.status === chip)) && (!word || String(i.name).toLowerCase().includes(word)))
}

/** { food, make, percent, high } in naira, or null when a cost is missing or there is no recipe. */
export function dishSums(dish) {
  if (dish.food_cost_kobo === null || dish.food_cost_kobo === undefined) return null
  const food = dish.food_cost_kobo / 100
  const price = (dish.price_kobo || 0) / 100
  const percent = price > 0 ? Math.round((food / price) * 100) : null
  return { food, make: price - food, percent, high: percent !== null && percent >= HIGH_COST_PERCENT }
}

export const MENU_CHIPS = [['all', 'All dishes'], ['norecipe', 'No recipe yet'], ['ready', 'Ready at once'], ['high', 'High food cost'], ['missing', 'Cost missing']]

/** PREP-3: the starting value of Needs preparing. A drink counted in pieces (every recipe line) needs nothing made; everything else does. Mirrors the server. */
export const suggestNeedsPrep = (lines) => !(lines.length > 0 && lines.every((l) => (l.kind === 'drink' || l.kind === 'shop') && l.base === 'pcs'))
export function menuShown(menu, chip, q, category) {
  const word = q.trim().toLowerCase()
  return menu.filter((m) => (chip === 'all' || (chip === 'norecipe' ? m.recipe.length === 0 : chip === 'ready' ? m.needs_prep === false : chip === 'high' ? !!dishSums(m)?.high : (m.cost_missing || []).length > 0 || m.recipe.length === 0))
    && (!category || (m.category || '') === category)
    && (!word || String(m.name).toLowerCase().includes(word)))
}

/** What the average cost becomes when a delivery is added; null when there is nothing to average with. Mirrors stock_apply. */
export function averageAfter(item, qty, unit, cost) {
  const q = Number(qty)
  const c = Number(cost)
  if (!(q > 0) || cost === '' || !(c >= 0) || item.cost_each === null || item.cost_each === undefined || !(item.held_all > 0)) return null
  const per = unit === 'pack' ? item.pack_size : FACTOR[unit]
  if (!per) return null
  const added = q * per
  const each = Math.max(Math.round((c / per) * 100) / 100, c > 0 ? 0.01 : 0)
  const avg = (item.cost_each * item.held_all + each * added) / (item.held_all + added)
  return { before: costPer(item.cost_each, item.unit), after: costPer(avg, item.unit), held: item.held_all, added, each: costPer(each, item.unit) }
}


// ---- PREP-2 ----------------------------------------------------------------------------------------------------------------
export const batchWord = (n) => `${n} batch${n === 1 ? '' : 'es'}`

/** What the kitchen should make today: items with a target that are low, with how many batches reach it (the server works it out). */
export const makeToday = (items) => items.filter((i) => i.make_today)

/** "None left" or "3 portions left", then what to aim for. */
export const todayLine = (i) => `${i.on_hand <= 0 ? 'None left' : `${i.on_hand_label} left`} · aim for ${i.make_today?.to_label || ''}`.trim()

/** Dishes that use an item: "Used in 3 dishes", plus other prepared items when there are some. */
export function usedText(i) {
  const list = i.used_in || []
  const dishes = list.filter((u) => u.kind !== 'prepared').length
  const preps = list.length - dishes
  if (list.length === 0) return 'Not used in a dish yet'
  const a = dishes ? `${dishes} dish${dishes === 1 ? '' : 'es'}` : ''
  const b = preps ? `${preps} prepared item${preps === 1 ? '' : 's'}` : ''
  return `Used in ${[a, b].filter(Boolean).join(' and ')}`
}

/** The check on a batch: null when the amount made is what the recipe gives, else how far off it is (both in stock units). */
export function yieldCheck(expected, got, base) {
  if (!(expected > 0) || !(got > 0) || got === expected) return null
  const diff = got - expected
  const pct = Math.round((Math.abs(diff) / expected) * 100)
  return { diff, pct, fewer: diff < 0, text: `${amount(Math.abs(diff), base, true)} ${diff < 0 ? 'fewer' : 'more'} (${pct}% ${diff < 0 ? 'less' : 'more'})` }
}

export const HISTORY_FILTERS = [['all', 'All'], ['made', 'Made'], ['thrown', 'Thrown away']]
export const historyShown = (rows, kind, q) => {
  const word = String(q || '').trim().toLowerCase()
  return rows.filter((r) => (kind === 'all' || r.action === kind) && (!word || `${r.label} ${r.by || ''} ${r.what}`.toLowerCase().includes(word)))
}

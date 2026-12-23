// STOCK-IMPORT-1: plain logic behind the stock spreadsheet screens (no React), so it can be tested with node.

export const PAGE = 25
export const SAVE_CHUNK = 100
export const TYPES = [['Ingredient', 'Ingredient'], ['Drink', 'Drink'], ['Room supply', 'Room supply'], ['Other sellable', 'Other sellable'], ['Dish', 'Dish']]
export const OUTLETS = [['', 'default'], ['Restaurant', 'Restaurant'], ['Bar', 'Bar'], ['Room service', 'Room service']]   // STOCK-IMPORT-2
export const COUNTED = [['', 'blank'], ['pcs', 'pcs'], ['kg', 'kg'], ['g', 'g'], ['L', 'L'], ['ml', 'ml']]
export const STATUS_WORD = { ok: 'OK', check: 'Check', fix: 'Fix' }

/** The words a person typed for the type, shown in the type drop-down: anything else is kept as typed. */
export function typeValue(raw) {
  const t = String(raw || '').trim().toLowerCase()
  if (['ingredient', 'ingredients', 'kitchen'].includes(t)) return 'Ingredient'
  if (['drink', 'drinks', 'bar'].includes(t)) return 'Drink'
  if (['room supply', 'room supplies', 'supply', 'supplies', 'housekeeping', 'consumable'].includes(t)) return 'Room supply'
  if (['dish', 'dishes', 'menu item', 'meal', 'food'].includes(t)) return 'Dish'
  if (['other sellable', 'other sellable item', 'sellable', 'something else to sell', 'shop', 'shop item', 'retail', 'for sale', 'item for sale', 'snack'].includes(t)) return 'Other sellable'
  return String(raw || '')
}

/** Rows with the cell at `field` of the row numbered `n` changed. Never changes the array it was given. */
export function editRow(rows, n, field, value) {
  return rows.map((r) => (r.n === n ? { ...r, [field]: value } : r))
}

/** The rows to show: all of them, or only those that need a look; one page. */
export function shownRows(rows, checks, onlyProblems, page) {
  const list = rows.map((row, i) => ({ row, check: checks[i] || null }))
    .filter((x) => !onlyProblems || (x.check && x.check.status !== 'ok'))
  const last = Math.max(1, Math.ceil(list.length / PAGE))
  const at = Math.min(Math.max(1, page), last)
  return { part: list.slice((at - 1) * PAGE, at * PAGE), total: list.length, page: at, last }
}

/** Rows to send when saving: everything that does not need a fix. The server checks them again and skips what it must. */
export function saveable(rows, checks) {
  return rows.filter((_r, i) => checks[i] && checks[i].status !== 'fix')
}

/** Dishes go last, so the stock they use is saved first, even when it is in an earlier or later part of the file. */
export function dishesLast(rows) {
  const dish = (r) => typeValue(r.type) === 'Dish'
  return [...rows.filter((r) => !dish(r)), ...rows.filter(dish)]
}

export function chunk(list, size = SAVE_CHUNK) {
  const out = []
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size))
  return out
}

/** One sentence for the end of the import. */
export function doneText({ created = 0, stocked = 0, updated = 0, menu = 0, skipped = 0 }) {
  const part = (n, one, many) => (n ? `${n} ${n === 1 ? one : many}` : '')
  const bits = [part(created, 'item added', 'items added'), part(stocked, 'item had stock added', 'items had stock added'), part(updated, 'item updated', 'items updated'), part(menu, 'menu item added', 'menu items added'), part(skipped, 'row skipped', 'rows skipped')].filter(Boolean)
  return bits.length ? `${bits.join(', ')}.` : 'Nothing was imported.'
}

const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`
/** A CSV of the rows that need a look, with the reason, to fix in Excel and bring back. */
export function problemCsv(rows, checks) {
  const head = ['Row in file', 'Type', 'Name', 'Counted in', 'Opening quantity', 'Cost each', 'Pack name', 'Pack size', 'Low-stock level', 'Category', 'Sell price', 'Sell at', 'Ingredients', 'ID', 'Problem']
  const lines = [head.map(q).join(',')]
  rows.forEach((r, i) => {
    const c = checks[i]
    if (!c || c.status === 'ok') return
    lines.push([r.n, r.type, r.name, r.unit, r.qty, r.cost, r.pack_name, r.pack_size, r.low, r.category, r.sell, r.sell_at, r.ingredients, r.id, (c.messages || []).map((m) => m.text).join(' ')].map(q).join(','))
  })
  return `\uFEFF${lines.join('\r\n')}\r\n`
}

/** A number typed for a low-stock level, tidied: digits and one dot only. */
export const tidyNumber = (v) => { const s = String(v).replace(/[^0-9.]/g, ''); const [a, ...r] = s.split('.'); return r.length ? `${a}.${r.join('')}` : s }

/** The low-stock levels panel: a stored level (pieces, grams or ml) as [number, unit] for the box. */
export function levelBox(level, unit) {
  if (level === null || level === undefined) return ['', unit === 'g' ? 'kg' : unit === 'ml' ? 'l' : 'pcs']
  if (unit === 'pcs') return [String(level), 'pcs']
  if (level >= 1000) return [String(level / 1000), unit === 'g' ? 'kg' : 'l']
  return [String(level), unit]
}

/** A level as words: 24 -> "24 pieces", 5000 g -> "5 kg". */
export function levelWords(level, unit) {
  if (level === null || level === undefined) return ''
  const [n, u] = levelBox(level, unit)
  return `${n} ${u === 'pcs' ? 'pieces' : u === 'l' ? 'L' : u}`
}

/** Where an item's warning number comes from, for the edit window. */
export function lowSource(item) {
  if (item.low_at !== null && item.low_at !== undefined) {
    return item.group_level ? { kind: 'own', text: `This item has its own number. The ${item.low_group} level is ${levelWords(item.group_level, item.unit)}.`, group: item.low_group } : { kind: 'own', text: '' }
  }
  if (item.low_eff !== null && item.low_eff !== undefined && item.low_group) return { kind: 'group', text: `Using the ${item.low_group} level (${levelWords(item.low_eff, item.unit)}). Type a number here to set one for this item only.` }
  return { kind: 'none', text: '' }
}

/** Whether the chosen items are all counted the same way (pieces, weight or volume): one number only makes sense then. */
export function sameUnit(items) {
  return new Set(items.map((i) => i.unit)).size <= 1
}

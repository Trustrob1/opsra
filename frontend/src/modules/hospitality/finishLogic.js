// HOTEL-SETUP-GAPS-1: the sums and words of the two "Finish setting up" windows.

const LINEN = /towel|sheet|pillow|duvet|linen|blanket/i      // washed and used again, so never ticked for the owner
export const COMMON_SUPPLIES = ['Toilet roll', 'Bath soap', 'Shampoo sachet', 'Dental kit', 'Slippers (pair)']

export const whole = (text) => {
  const s = String(text ?? '').replace(/[,\s]/g, '')
  return /^\d+$/.test(s) ? Number(s) : null
}

/** The lines of the supplies window for one branch: the hotel's own supply items first, then common ones it has not listed. */
export function supplyRows(branch) {
  const saved = Object.fromEntries((branch.lines || []).map((l) => [String(l.product_id), l.quantity]))
  const rows = (branch.items || []).map((i) => ({
    key: String(i.product_id), product_id: String(i.product_id), name: i.label, on: saved[i.product_id] !== undefined || (!branch.lines?.length && !LINEN.test(i.label)),
    per: saved[i.product_id] !== undefined ? String(saved[i.product_id]) : '', have: '', counted: Number(i.on_hand) > 0 ? Number(i.on_hand) : 0,
  }))
  const listed = new Set(rows.map((r) => r.name.trim().toLowerCase()))
  return [...rows, ...COMMON_SUPPLIES.filter((n) => !listed.has(n.toLowerCase())).map((n) => ({ key: n, product_id: '', name: n, on: false, per: '', have: '', counted: 0 }))]
}

const plural = (name, n) => {
  const s = name.toLowerCase()
  if (n === 1 || /(s|\))$/.test(s)) return s
  return /(ch|sh|x)$/.test(s) ? `${s}es` : `${s}s`
}

const join = (words) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`)

/** What the ticked lines mean, in one or two sentences. Empty until something has a number. */
export function supplySummary(rows) {
  const used = rows.filter((r) => r.on && r.name.trim() && whole(r.per))
  if (!used.length) return ''
  const first = `Each room cleaned takes ${join(used.map((r) => `${whole(r.per)} ${plural(r.name.trim(), whole(r.per))}`))}.`
  const stocked = used.map((r) => ({ name: r.name.trim(), rooms: Math.floor((r.counted || whole(r.have) || 0) / whole(r.per)) })).filter((r) => r.rooms > 0)
  if (!stocked.length) return first
  const low = stocked.reduce((a, b) => (b.rooms < a.rooms ? b : a))
  return `${first} Your ${low.name.toLowerCase()} is enough for ${low.rooms} room${low.rooms === 1 ? '' : 's'}.`
}

export const UNITS_FOR = { pcs: [['pcs', 'pieces']], g: [['g', 'g'], ['kg', 'kg']], ml: [['ml', 'ml'], ['l', 'litres']] }
const FACTOR = { pcs: 1, g: 1, kg: 1000, ml: 1, l: 1000 }

const baseAmount = (row) => {
  const n = Number(String(row.quantity ?? '').replace(/[,\s]/g, ''))
  return Number.isFinite(n) && n > 0 ? n * FACTOR[row.unit] : 0
}

/** "Your kitchen stock makes about 60 plates. Rice runs out first." Only when every ingredient has been counted. */
export function platesText(rows, ingredients) {
  const used = rows.filter((r) => r.product_id && baseAmount(r))
  if (!used.length) return ''
  const each = used.map((r) => {
    const item = ingredients.find((i) => i.product_id === r.product_id)
    return { name: item?.name, plates: item?.on_hand > 0 ? Math.floor(item.on_hand / baseAmount(r)) : null }
  })
  if (each.some((e) => e.plates === null)) return ''
  const low = each.reduce((a, b) => (b.plates < a.plates ? b : a))
  return `Your kitchen stock makes about ${low.plates} plate${low.plates === 1 ? '' : 's'}. ${low.name} runs out first.`
}

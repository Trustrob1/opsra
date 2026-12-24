// ADD-ITEM-1: the sums and the request body of the Add new item window (no React here, so they can be tested).
export const KINDS = [['drink', 'Drink'], ['shop', 'Shop item'], ['dish', 'Dish'], ['ingredient', 'Food ingredient'], ['consumable', 'Room supply'], ['game', 'Game'], ['service', 'Service']]
export const KIND_NAME = Object.fromEntries(KINDS)
export const isPieces = (kind) => kind === 'drink' || kind === 'shop'
export const isMenu = (kind) => kind === 'drink' || kind === 'shop' || kind === 'dish' || kind === 'game'
export const isStock = (kind) => kind === 'drink' || kind === 'shop' || kind === 'ingredient' || kind === 'consumable'
export const looksScanned = (q) => /^\d{6,}$/.test(String(q || '').trim())

const n = (v) => Number(String(v ?? '').replace(/,/g, '')) || 0
const FACTOR = { pcs: 1, g: 1, kg: 1000, ml: 1, l: 1000 }
export const baseOf = (unit) => (unit === 'kg' || unit === 'g' ? 'g' : unit === 'l' || unit === 'ml' ? 'ml' : 'pcs')

/** How much was bought, in the smallest unit (pieces, grams or millilitres). */
export function bought(f) {
  if (f.counted === 'pack') return n(f.qty) * n(f.packSize)
  return Math.round(n(f.qty) * (FACTOR[f.unit] || 1))
}
/** The part of the request about what arrived. */
export function boughtBody(f) {
  if (!n(f.qty)) return {}
  if (f.counted === 'pack') return { quantity: f.qty, pack_size: n(f.packSize), pack_name: f.packName || 'carton', ...(n(f.cost) ? { pack_cost: f.cost } : {}) }
  if (f.unit === 'pcs') return { quantity: f.qty, quantity_unit: 'pcs', ...(n(f.cost) ? { unit_cost: f.cost } : {}) }
  return { quantity: f.qty, quantity_unit: f.unit, ...(n(f.cost) ? { total_cost: f.cost } : {}) }
}
/** A send box holds pieces for counted things, and the chosen unit (kg, litres) for the others. */
export const sendTotal = (sends, unit) => Math.round(Object.values(sends).reduce((s, v) => s + n(v), 0) * (FACTOR[unit] || 1))
export const sendsBody = (sends, unit) => Object.entries(sends).filter(([, v]) => n(v) > 0).map(([property_id, quantity]) => ({ property_id, quantity, unit }))
export function shown(base, unit) {
  const v = base / (FACTOR[unit] || 1)
  return `${Number.isInteger(v) ? v : Number(v.toFixed(3))} ${unit === 'pcs' ? (v === 1 ? 'piece' : 'pieces') : unit === 'l' ? 'litres' : unit}`
}
export const eachCost = (f) => (f.counted === 'pack' && n(f.cost) && n(f.packSize) ? n(f.cost) / n(f.packSize) : null)
export const toKoboN = (v) => Math.round(n(v) * 100)

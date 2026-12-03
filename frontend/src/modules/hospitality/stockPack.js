/** Pack sizes and units for hotel stock forms (HOSP-5a). */
export const UNITS = { pcs: [['pcs', 'pieces']], g: [['kg', 'kg'], ['g', 'g']], ml: [['l', 'litres'], ['ml', 'ml']] }
const FACTOR = { pcs: 1, g: 1, kg: 1000, ml: 1, l: 1000 }

/** What the form holds for an item: { packName, packSize, packUnit, track } (size shown in kg or L when it is a whole number of them). */
export function packFromItem(i, unit) {
  const base = i?.pack_size || 0
  const big = unit !== 'pcs' && base >= 1000 && base % 1000 === 0
  const u = big ? UNITS[unit][0][0] : UNITS[unit][UNITS[unit].length - 1][0]
  return { packName: i?.pack_name || '', packSize: base ? String(base / FACTOR[u]) : '', packUnit: u, track: !!i?.track_expiry }
}

/** The fields to send: pack_size in the smallest unit (or null to clear), pack_name, track_expiry. */
export function packBody(v) {
  const n = Number(v.packSize)
  return { pack_size: n > 0 ? Math.round(n * FACTOR[v.packUnit]) : null, ...(n > 0 ? { pack_name: v.packName.trim() || 'pack' } : {}), track_expiry: !!v.track }
}

export const emptyPack = (unit) => ({ packName: '', packSize: '', packUnit: UNITS[unit][UNITS[unit].length - 1][0], track: false })

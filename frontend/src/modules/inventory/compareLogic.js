/**
 * frontend/src/modules/inventory/compareLogic.js
 * COMPARE-LOC-1 - the numbers behind Inventory > Compare locations: one row per product size, one column per place.
 * Pure functions (no screen code) so they can be tested. Nothing here writes anything.
 *
 * A cell is one of: none (this place never held the size), ok, zero (nothing here, nothing wrong), low, out.
 * Low and out use the place's own low level when one is set (loc.reorder_level), otherwise they follow the whole product:
 * when the product is low overall, a place holding it is amber and a place with none left is red.
 */
const num = (v) => Number(v || 0)

/** 1500 g -> "1.5 kg", 2000 ml -> "2 L"; pieces (and general products) are plain numbers. */
export function qtyText(n, unit) {
  const v = num(n)
  const fmt = (x) => x.toLocaleString('en-NG', { maximumFractionDigits: 2 })
  if (unit === 'g') return Math.abs(v) >= 1000 ? `${fmt(v / 1000)} kg` : `${fmt(v)} g`
  if (unit === 'ml') return Math.abs(v) >= 1000 ? `${fmt(v / 1000)} L` : `${fmt(v)} ml`
  return fmt(v)
}

export const moneyText = (n) => `₦${num(n).toLocaleString('en-NG', { maximumFractionDigits: 0 })}`
export const moneyShort = (n) => {
  const v = num(n)
  if (Math.abs(v) >= 1e6) return `₦${(v / 1e6).toLocaleString('en-NG', { maximumFractionDigits: 2 })}m`
  if (Math.abs(v) >= 1e3) return `₦${(v / 1e3).toLocaleString('en-NG', { maximumFractionDigits: 0 })}k`
  return moneyText(v)
}

/** The places to show: the picked ones, or every active place (a switched-off place only when it still holds stock). */
export function shownPlaces(locations, items, picked) {
  const all = locations || []
  if (picked && picked.length) return all.filter((l) => picked.includes(l.id))
  const stocked = new Set()
  for (const r of items || []) for (const x of r.locations || []) if (num(x.on_hand) || num(x.in_transit_in)) stocked.add(x.location_id)
  return all.filter((l) => l.is_active || stocked.has(l.id))
}

export function cellFor(row, loc) {
  const x = (row.locations || []).find((l) => l.location_id === loc.id)
  if (!x) return { id: loc.id, state: 'none', has: false, on_hand: 0, available: 0, transit: 0, value: null }
  const available = num(x.available)
  const own = x.reorder_level === null || x.reorder_level === undefined ? null : num(x.reorder_level)
  let state = 'ok'
  if (own !== null) state = available <= 0 ? 'out' : available <= own ? 'low' : 'ok'
  else if (row.low) state = available <= 0 ? 'out' : 'low'
  else if (available <= 0) state = 'zero'
  const cost = row.cost_price === null || row.cost_price === undefined ? null : num(row.cost_price)
  return { id: loc.id, state, has: true, on_hand: num(x.on_hand), available, transit: num(x.in_transit_in),
           value: cost === null ? null : cost * num(x.on_hand) }
}

export function categories(items) {
  return [...new Set((items || []).map((r) => r.category).filter(Boolean))].sort((a, b) => a.localeCompare(b))
}

/** The table: filtered rows with a cell per shown place, a total per row, and a value line per place. */
export function buildCompare(items, places, { q = '', category = '', low = false } = {}) {
  const needle = String(q || '').trim().toLowerCase()
  const rows = []
  for (const r of items || []) {
    if (needle && !`${r.title || ''} ${r.variant || ''} ${r.sku || ''} ${r.category || ''}`.toLowerCase().includes(needle)) continue
    if (category && r.category !== category) continue
    const cells = places.map((p) => cellFor(r, p))
    const flagged = cells.some((c) => c.state === 'low' || c.state === 'out')
    if (low && !flagged) continue
    if (!cells.some((c) => c.has)) continue                        // not kept in any shown place
    rows.push({ key: `${r.product_id}|${r.variant}`, item: r, cells, flagged,
                total: cells.reduce((n, c) => n + c.available, 0),
                transit: cells.reduce((n, c) => n + c.transit, 0),
                value: cells.some((c) => c.value !== null) ? cells.reduce((n, c) => n + (c.value || 0), 0) : null })
  }
  const canValue = (items || []).some((r) => 'cost_price' in r)
  const valueByPlace = places.map((_p, i) => rows.reduce((n, r) => n + (r.cells[i].value || 0), 0))
  const missingCost = rows.filter((r) => 'cost_price' in r.item && r.item.cost_price == null && r.cells.some((c) => c.on_hand > 0)).length
  return { rows, canValue, valueByPlace, valueTotal: valueByPlace.reduce((n, v) => n + v, 0), missingCost,
           anyCost: rows.some((r) => r.value !== null) }
}

/** One cell as text for the screen or the file. */
export function cellText(cell, unit, mode) {
  if (!cell.has) return '—'
  if (mode === 'value') return cell.value === null ? '—' : moneyShort(cell.value)
  return qtyText(cell.available, unit)
}

/** CSV rows (header first) for what is on screen; Excel opens it. */
export function compareCsv(model, places, mode) {
  const esc = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }
  const head = ['Product', 'Size', 'Category', ...places.map((p) => p.name), mode === 'value' ? 'Total value' : 'Total']
  const lines = model.rows.map((r) => [r.item.title, r.item.variant || 'One size', r.item.category || '',
    ...r.cells.map((c) => (c.has ? (mode === 'value' ? (c.value === null ? '' : Math.round(c.value)) : c.available) : '')),
    mode === 'value' ? (r.value === null ? '' : Math.round(r.value)) : r.total])
  return [head, ...lines].map((l) => l.map(esc).join(',')).join('\r\n')
}

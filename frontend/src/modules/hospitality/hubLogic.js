// STOCK-ONE-1: the figures behind the one Stock screen (kept apart so they can be tested).
export const KIND_LABEL = { drink: 'Drink', shop: 'Shop item', ingredient: 'Ingredient', consumable: 'Room supply', game: 'Game', other: 'Product' }

export function qtyText(n, unit) {
  const v = Number(n) || 0
  if (unit === 'g' || unit === 'ml') {
    const big = unit === 'g' ? 'kg' : 'L'
    return Math.abs(v) >= 1000 ? `${+(v / 1000).toFixed(2)} ${big}` : `${v} ${unit}`
  }
  return String(v)
}

// product id -> the menu entries that sell exactly one of it (that price IS the product's selling price)
export function sellPrices(menus) {
  const out = {}
  for (const { branch, items } of menus) {
    for (const m of items || []) {
      const r = m.recipe || []
      if (r.length !== 1 || r[0].unit !== 'pcs' || Number(r[0].quantity) !== 1) continue
      ;(out[r[0].product_id] ||= []).push({ menu_id: m.id, branch, price_kobo: m.price_kobo, outlet: m.outlet, name: m.name })
    }
  }
  return out
}

export const samePrice = (list) => (list || []).every((x) => x.price_kobo === list[0].price_kobo)

export function hubRows(stock, items, menus, lowItems = {}) {
  const kinds = Object.fromEntries((items || []).map((i) => [i.product_id, i]))
  const prices = sellPrices(menus || [])
  const rows = (stock || []).filter((r) => r.product_active !== false).map((r) => {
    const h = kinds[r.product_id]
    const places = Object.fromEntries((r.locations || []).map((l) => [l.location_id, l.on_hand]))
    return {
      key: `${r.product_id}|${r.variant || ''}`, product_id: r.product_id, variant: r.variant || '', name: r.variant ? `${r.title} · ${r.variant}` : r.title, title: r.title,
      kind: h?.kind || 'other', unit: h?.unit || r.unit || 'pcs', category: h?.category || r.category || '', places, total: r.on_hand,
      low: h ? r.on_hand <= 0 || (lowItems[r.product_id] ?? h.low_eff) >= r.on_hand : !!r.low, prices: prices[r.product_id] || [], item: h || null, row: r,
    }
  })
  const games = new Map()
  for (const { branch, items: list } of menus || []) {
    for (const m of list || []) {
      if (m.outlet !== 'games') continue
      const g = games.get(m.name) || { key: `game|${m.name}`, name: m.name, title: m.name, kind: 'game', unit: 'pcs', category: '', places: {}, total: null, low: false, prices: [] }
      g.prices.push({ menu_id: m.id, branch, price_kobo: m.price_kobo })
      games.set(m.name, g)
    }
  }
  return [...rows, ...games.values()].sort((a, b) => a.name.localeCompare(b.name))
}

export function filterRows(rows, chip, q) {
  const needle = String(q || '').trim().toLowerCase()
  return rows.filter((r) => (chip === 'all' || (chip === 'low' ? r.low : r.kind === chip)) && (!needle || `${r.name} ${r.category}`.toLowerCase().includes(needle)))
}

// Only places that are in use get a column: the main store, a branch's own places, or anywhere holding something.
export function columns(locations, rows) {
  return (locations || []).filter((l) => l.is_active !== false && (l.is_default || rows.some((r) => Number(r.places[l.id]) > 0)))
}

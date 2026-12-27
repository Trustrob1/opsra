// HOTEL-OPENING-STOCK-1 / 2: what the owner typed (or the sheet filled in) turned into what gets saved.
export const STORE = 'store'
export const keyOf = (branchId, productId) => `${branchId}:${productId}`
const NUMBER = /^(\d{1,3}(,\d{3})+|\d+)(\.\d{1,3})?$/
const text = (v) => String(v ?? '').trim()
export const isBad = (v) => text(v) !== '' && !NUMBER.test(text(v))
export const amount = (v) => Number(text(v).replace(/,/g, '')) || 0

/** The boxes of one item: each place that uses it, then "spare in the store" where the branch has one. */
export const boxesOf = (branch, item) => [...item.places, ...(item.store ? [STORE] : [])]

/** What a box shows: what was typed, else the sheet's number in the first box. */
export function boxValue(counts, branch, item, box) {
  const typed = counts[keyOf(branch.id, item.product_id)]?.[box]
  return typed ?? (box === boxesOf(branch, item)[0] ? item.sheet_qty : '')
}

/** Every item with a quantity above 0 in any box, in every branch. */
export function stockLines(branches, counts, costs = {}) {
  const out = []
  for (const b of branches || []) {
    for (const g of b.groups) {
      for (const item of g.items) {
        const got = {}
        for (const box of boxesOf(b, item)) {
          const v = text(boxValue(counts, b, item, box))
          if (amount(v)) got[box] = v
        }
        if (!Object.keys(got).length) continue
        const cost = text(costs[keyOf(b.id, item.product_id)])
        out.push({ property_id: b.id, product_id: item.product_id, unit: item.unit, counts: got, ...(cost ? { cost } : {}) })
      }
    }
  }
  return out
}

/** Only the prices that were typed, and the items said not to be sold. */
export function saleLines(sales, prices) {
  const out = []
  for (const s of sales || []) {
    const t = prices[s.product_id]
    if (!t) continue
    if (t.not_sold) { out.push({ product_id: s.product_id, not_sold: true }); continue }
    // HOTEL-SELL-POINTS-1: a price typed for one place only
    const places = Object.fromEntries(Object.entries(t.places || {}).filter(([, v]) => amount(v)).map(([k, v]) => [k, text(v)]))
    const typed = t.price !== undefined && (amount(t.price) || s.not_sold)
    if (typed || Object.keys(places).length) out.push({ product_id: s.product_id, ...(typed ? { price: text(t.price) } : {}), ...(Object.keys(places).length ? { places } : {}) })
  }
  return out
}

/** A very big weight is usually a slip: 2,666 kg instead of 26.66 kg. */
export function bigWeight(unit, v) {
  const n = amount(v)
  return unit === 'kg' && n >= 500 ? `${n.toLocaleString('en-NG')} kg is about ${Math.round(n / 50)} bags of 50 kg. Is that right?` : ''
}

/** What a place's own price box shows: what was typed, else the price already set there. */
export const placePriceOf = (s, prices, pointId) => prices[s.product_id]?.places?.[pointId] ?? s.places?.[pointId] ?? ''

export const priceOf = (s, prices) => {
  const t = prices[s.product_id]
  if (t?.not_sold ?? s.not_sold) return null                // not sold
  return t?.price ?? s.price
}

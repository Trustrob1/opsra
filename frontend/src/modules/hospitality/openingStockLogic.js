// HOTEL-OPENING-STOCK-1: what the owner typed (or the sheet filled in) turned into what gets saved.
export const keyOf = (branchId, productId) => `${branchId}:${productId}`
const NUMBER = /^(\d{1,3}(,\d{3})+|\d+)(\.\d{1,3})?$/
const amount = (v) => String(v ?? '').trim()
export const isBad = (v) => amount(v) !== '' && !NUMBER.test(amount(v))

/** Every line with a quantity above 0, in every branch. typed[key] = { qty, cost } overrides what the sheet said. */
export function stockLines(branches, typed) {
  const out = []
  for (const b of branches || []) {
    for (const item of b.items) {
      const t = typed[keyOf(b.id, item.product_id)] || {}
      const qty = amount(t.qty ?? item.qty)
      if (!Number(qty.replace(/,/g, ''))) continue
      const cost = amount(t.cost)
      out.push({ property_id: b.id, product_id: item.product_id, qty, unit: item.unit, ...(cost ? { cost } : {}) })
    }
  }
  return out
}

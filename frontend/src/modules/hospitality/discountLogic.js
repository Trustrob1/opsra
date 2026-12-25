// ORDER-DISC-1: the sums behind an order discount (the server repeats every check).
export function discountKobo(discount, subtotal) {
  if (!discount || !(subtotal > 0)) return 0
  if (discount.percent) return Math.min(subtotal, Math.round((subtotal * discount.percent) / 100))
  return Math.min(subtotal, discount.amount_kobo || 0)
}

/** 'ok' | 'ask' (above the front desk limit) | 'empty' | 'all' (100% or more: that is Complimentary) */
export function discountState(kind, value, subtotal, limitPct, manager) {
  const n = Number(value)
  if (!(n > 0) || !(subtotal > 0)) return { state: 'empty', kobo: 0 }
  const kobo = kind === 'percent' ? Math.round((subtotal * n) / 100) : Math.round(n * 100)
  if (kind === 'percent' ? n >= 100 : kobo >= subtotal) return { state: 'all', kobo }
  if (manager || kobo <= Math.floor((subtotal * (limitPct || 0)) / 100)) return { state: 'ok', kobo }
  return { state: 'ask', kobo }
}

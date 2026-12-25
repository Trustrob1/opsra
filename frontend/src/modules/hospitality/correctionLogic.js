/** ORDER-CORR-1: what the correction panel sends, and the words for money and stock. No React here, so it can be tested. */
export const METHOD_WORD = { cash: 'cash', pos: 'POS', bank_transfer: 'bank transfer', ussd: 'USSD', paystack: 'Paystack', other: 'other' }

/** state = { qty: {lineId: n}, went: {lineId: true (returned) | false (wasted)}, add: [{menu_item_id, quantity}], method } */
export function buildBody(lines, state, { paidMethod = null, account = '' } = {}) {
  const out = { lines: [], add: state.add.filter((a) => a.menu_item_id).map((a) => ({ menu_item_id: a.menu_item_id, quantity: a.quantity })) }
  let missing = false
  for (const l of lines) {
    const q = state.qty[l.id] ?? l.quantity
    if (q === l.quantity) continue
    const row = { line_id: l.id, quantity: q }
    if (q < l.quantity && l.status !== 'new') {
      if (typeof state.went[l.id] !== 'boolean') missing = true
      else row.returned = state.went[l.id]
    }
    out.lines.push(row)
  }
  if (paidMethod && state.method && state.method !== paidMethod) out.method = state.method
  if (account) out.payment_account_id = account
  return { body: out, missing, changed: out.lines.length > 0 || out.add.length > 0 || !!out.method }
}

export function moneyLines(money, format) {
  return (money || []).map((m) => (m.type === 'refund' ? `Give back ${format(m.kobo)} in ${METHOD_WORD[m.method] || m.method}` : `Collect ${format(m.kobo)} by ${METHOD_WORD[m.method] || m.method}`))
}

export function stockLines(stock) {
  const word = { returned: 'back into stock', wasted: 'wasted', taken: 'taken from stock' }
  return (stock || []).map((s) => `${s.quantity} × ${s.name}: ${word[s.what] || s.what}`)
}

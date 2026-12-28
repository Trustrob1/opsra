/** REP-MOVE-1: the sums behind moving stock between sales places (no React, tested with node). */
const unitsText = (lines) => {
  if (lines.every((l) => l.unit === 'pcs')) {
    const n = lines.reduce((t, l) => t + Number(l.quantity || 0), 0)
    return `${n.toLocaleString()} ${n === 1 ? 'item' : 'items'}`
  }
  return 'stock'
}

export const cardTitle = (card) => {
  const text = unitsText(card.lines)
  return text === 'stock' ? 'Stock' : text
}

/** rows: [{key, item: 'product|variant', qty}] against what the sending place has. */
export function moveState(items, rows) {
  const lines = [], over = [], used = new Set()
  let ready = true
  for (const r of rows) {
    if (!r.item && !r.qty) continue
    const it = items.find((i) => `${i.product_id}|${i.variant}` === r.item)
    const n = Number(r.qty)
    if (!it || !Number.isInteger(n) || n <= 0 || used.has(r.item)) { ready = false; continue }
    used.add(r.item)
    if (n > it.available) over.push(r.key)
    lines.push({ product_id: it.product_id, variant: it.variant, quantity: n, unit: it.unit })
  }
  ready = ready && lines.length > 0 && over.length === 0
  return { lines: lines.map(({ unit, ...l }) => l), over, ready, label: lines.length ? `Send ${unitsText(lines)}` : 'Send stock' }
}

/** Every line needs a count no higher than what was sent; anything less needs a reason. */
export function countState(sent, got, why) {
  let ready = true, short = false
  const lines = sent.map((l) => {
    const text = got[l.line_id] ?? ''
    const n = Number(text)
    if (text === '' || !Number.isInteger(n) || n < 0 || n > l.quantity) ready = false
    else if (n < l.quantity) short = true
    return { line_id: l.line_id, quantity: n, ...(n < l.quantity ? { reason: why.trim() } : {}) }
  })
  if (short && !why.trim()) ready = false
  const counted = sent.map((l, i) => ({ unit: l.unit, quantity: ready ? lines[i].quantity : 0 }))
  return { lines, short, ready, label: ready ? `Accept ${unitsText(counted)}` : 'Accept stock' }
}

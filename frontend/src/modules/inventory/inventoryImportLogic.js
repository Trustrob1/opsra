// INV-IMPORT-1: plain logic behind the Inventory > Stock spreadsheet upload (no React), so it can be tested with node.

export const PAGE = 25
export const SAVE_CHUNK = 25
export const STATUS_WORD = { ok: 'OK', check: 'Check', fix: 'Fix' }

/** Rows with the cell `field` of the row numbered `n` changed. Never changes the array it was given. */
export function editRow(rows, n, field, value) {
  return rows.map((r) => (r.n === n ? { ...r, [field]: value } : r))
}

/** The rows to show: all of them, or only those that need a look; one page. */
export function shownRows(rows, checks, onlyProblems, page) {
  const list = rows.map((row, i) => ({ row, check: checks[i] || null }))
    .filter((x) => !onlyProblems || (x.check && x.check.status !== 'ok'))
  const last = Math.max(1, Math.ceil(list.length / PAGE))
  const at = Math.min(Math.max(1, page), last)
  return { part: list.slice((at - 1) * PAGE, at * PAGE), total: list.length, page: at, last }
}

/** Rows to send when saving: everything that does not need a fix. The server checks them again. */
export function saveable(rows, checks) {
  return rows.filter((_r, i) => checks[i] && checks[i].status !== 'fix')
}

/** Rows in saving groups of about `size`. A product's rows (its sizes and places) are never split between two groups. */
export function chunkByProduct(rows, size = SAVE_CHUNK) {
  const byName = new Map()
  rows.forEach((r) => {
    const k = String(r.name || '').trim().toLowerCase()
    if (!byName.has(k)) byName.set(k, [])
    byName.get(k).push(r)
  })
  const out = []
  let cur = []
  for (const group of byName.values()) {
    if (cur.length && cur.length + group.length > size) { out.push(cur); cur = [] }
    cur = cur.concat(group)
  }
  if (cur.length) out.push(cur)
  return out
}

/** Only digits, one dot and a thousands comma: for quantity, cost and price cells. */
export const tidyNumber = (v) => String(v).replace(/[^0-9.,₦NnGg]/g, '')
export const tidyWhole = (v) => String(v).replace(/[^0-9,]/g, '')

/** One sentence for the end of the import. */
export function doneText({ created = 0, stocked = 0, updated = 0, skipped = 0, failed = 0 }) {
  const part = (n, one, many) => (n ? `${n} ${n === 1 ? one : many}` : '')
  const bits = [part(created, 'product added', 'products added'), part(stocked, 'stock line received', 'stock lines received'),
    part(updated, 'cost, level or code saved', 'costs, levels or codes saved'), part(skipped, 'row left out', 'rows left out'), part(failed, 'row failed', 'rows failed')].filter(Boolean)
  return bits.length ? `${bits.join(', ')}.` : 'Nothing was imported.'
}

const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`
/** A CSV of the rows that need a look, with the reason, to fix in Excel and bring back. */
export function problemCsv(rows, checks) {
  const head = ['Row in file', 'Product name', 'Size', 'Selling price', 'Category', 'Subcategory', 'SKU', 'Barcode', 'Cost price', 'Low-stock level', 'Location', 'Opening quantity', 'Problem']
  const lines = [head.map(q).join(',')]
  rows.forEach((r, i) => {
    const c = checks[i]
    if (!c || c.status === 'ok') return
    lines.push([r.n, r.name, r.size, r.price, r.category, r.sub, r.sku, r.barcode, r.cost, r.low, r.location, r.qty, (c.messages || []).map((m) => m.text).join(' ')].map(q).join(','))
  })
  return `\uFEFF${lines.join('\r\n')}\r\n`
}

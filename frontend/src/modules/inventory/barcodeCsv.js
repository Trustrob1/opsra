/**
 * frontend/src/modules/inventory/barcodeCsv.js
 * BARCODE-2 — reads a spreadsheet saved as CSV (columns product, size, barcode) and writes the template to fill in.
 * Handles quotes, a leading BOM, Windows line endings and a ; or tab separator (Excel in some regions).
 */
export function parseCsv(text) {
  const src = String(text || '').replace(/^\uFEFF/, '')
  const first = src.split(/\r?\n/, 1)[0] || ''
  const sep = [',', ';', '\t'].map((c) => [c, first.split(c).length]).sort((a, b) => b[1] - a[1])[0][0]
  const rows = []
  let row = []
  let cell = ''
  let q = false
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (q) {
      if (ch === '"') { if (src[i + 1] === '"') { cell += '"'; i++ } else q = false } else cell += ch
    } else if (ch === '"') q = true
    else if (ch === sep) { row.push(cell); cell = '' }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && src[i + 1] === '\n') i++; row.push(cell); cell = ''; if (row.some((c) => c.trim())) rows.push(row); row = [] }
    else cell += ch
  }
  row.push(cell)
  if (row.some((c) => c.trim())) rows.push(row)
  return rows
}

const NAMES = { product: ['product', 'title', 'name', 'item'], size: ['size', 'variant'], barcode: ['barcode', 'code', 'ean', 'upc', 'gtin'] }

/** { rows: [{product, size, barcode}], error } from CSV text. The first row must name the columns. */
export function barcodeRows(text) {
  const all = parseCsv(text)
  if (all.length < 2) return { rows: [], error: 'The file has no rows. Put the column names on the first line, then one product size per line.' }
  const head = all[0].map((h) => h.trim().toLowerCase())
  const at = (k) => head.findIndex((h) => NAMES[k].includes(h))
  const [pi, si, bi] = [at('product'), at('size'), at('barcode')]
  if (pi < 0 || bi < 0) return { rows: [], error: 'The first line must have the columns "product" and "barcode" (and "size" if a product has sizes).' }
  const rows = all.slice(1).map((r) => ({ product: (r[pi] || '').trim(), size: si >= 0 ? (r[si] || '').trim() : '', barcode: (r[bi] || '').trim() }))
    .filter((r) => r.product || r.barcode)
  return { rows, error: rows.length ? '' : 'No rows with a product and a barcode were found.' }
}

const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`
/** A CSV of every product size with its current barcode, to fill in and bring back. */
export const barcodeTemplate = (items) => `\uFEFFproduct,size,barcode\r\n${items.map((r) => [q(r.title), q(r.variant), q(r.barcode || '')].join(',')).join('\r\n')}\r\n`

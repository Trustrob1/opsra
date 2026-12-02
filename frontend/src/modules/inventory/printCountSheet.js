/**
 * frontend/src/modules/inventory/printCountSheet.js
 * COUNT-2 — a paper count sheet for the people who count: every product and size at the location with a box to write the
 * number in. It does not show what the system expects (a blind count). Printed A4, repeating header, one row per size.
 */
import { escHtml, printHtml } from './printFrame'

export function countSheetHtml(count, businessName = '') {
  const lines = [...(count.lines || [])].sort((a, b) => `${a.title} ${a.variant}`.localeCompare(`${b.title} ${b.variant}`))
  const when = count.started_at ? new Date(count.started_at).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''
  const rows = lines.map((l, i) => `<tr><td class="n">${i + 1}</td><td><b>${escHtml(l.title)}</b>${l.variant ? `<div class="s">${escHtml(l.variant)}</div>` : ''}</td>`
    + `<td class="c">${escHtml(l.barcode || l.sku || '')}</td><td class="box"></td><td class="note"></td></tr>`).join('')
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Count sheet</title><style>
@page { size: A4; margin: 12mm; }
* { box-sizing: border-box; }
body { font-family: Arial, sans-serif; color: #000; font-size: 11pt; margin: 0; }
h1 { font-size: 16pt; margin: 0 0 2mm; } .meta { color: #333; font-size: 10pt; margin-bottom: 4mm; }
.sign { display: flex; gap: 10mm; margin: 0 0 5mm; font-size: 10pt; } .sign span { flex: 1; border-bottom: 1px solid #000; padding-bottom: 1mm; }
table { width: 100%; border-collapse: collapse; } thead { display: table-header-group; }
th { text-align: left; font-size: 9.5pt; border-bottom: 2px solid #000; padding: 2mm 2mm; }
td { border-bottom: 1px solid #999; padding: 2.5mm 2mm; vertical-align: middle; } tr { page-break-inside: avoid; }
.n { width: 9mm; color: #555; } .s { font-size: 9.5pt; color: #333; } .c { width: 38mm; font-size: 9.5pt; letter-spacing: .5px; }
.box { width: 26mm; border-left: 1px solid #999; border-right: 1px solid #999; height: 11mm; } .note { width: 38mm; }
</style></head><body>
<h1>Stock count${count.location_name ? ` - ${escHtml(count.location_name)}` : ''}</h1>
<div class="meta">${escHtml(businessName)}${businessName ? ' · ' : ''}Started ${escHtml(when)}${count.started_by_name ? ` by ${escHtml(count.started_by_name)}` : ''} · ${lines.length} lines</div>
<div class="sign"><span>Counted by:</span><span>Checked by:</span><span>Date:</span></div>
<table><thead><tr><th>#</th><th>Product and size</th><th>Barcode / SKU</th><th>Counted</th><th>Note</th></tr></thead><tbody>${rows}</tbody></table>
</body></html>`
}

export const printCountSheet = (count, businessName) => printHtml(countSheetHtml(count, businessName))

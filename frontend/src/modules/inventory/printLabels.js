/**
 * frontend/src/modules/inventory/printLabels.js
 * BARCODE-1 — prints product barcode labels from the browser's print dialog.
 *   roll   one label per page, 50 x 30 mm (a small label printer)
 *   sheet  an A4 page of 3 x 8 labels (a normal printer and sticky label paper)
 * labels: [{ title, size, code, count }]. A code that cannot be drawn is skipped (the screen already says so).
 */
import { eanSvg } from './ean'

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

export function labelsHtml(labels, layout = 'roll') {
  const one = (l) => {
    const svg = eanSvg(l.code, 40)
    if (!svg) return ''
    return `<div class="lb"><div class="t">${esc(l.title)}</div>${l.size ? `<div class="s">${esc(l.size)}</div>` : ''}<div class="bc">${svg}</div><div class="n">${esc(l.code)}</div></div>`
  }
  const all = labels.flatMap((l) => Array.from({ length: Math.max(0, Math.min(500, Number(l.count) || 0)) }, () => one(l))).join('')
  const sheet = layout === 'sheet'
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Barcode labels</title><style>
@page { size: ${sheet ? 'A4' : '50mm 30mm'}; margin: ${sheet ? '10mm 7mm' : '0'}; }
* { box-sizing: border-box; }
body { margin: 0; font-family: Arial, sans-serif; color: #000; }
.wrap { ${sheet ? 'display: grid; grid-template-columns: repeat(3, 64mm); grid-auto-rows: 33mm; gap: 0 2mm;' : ''} }
.lb { width: ${sheet ? '64mm' : '50mm'}; height: ${sheet ? '33mm' : '30mm'}; padding: 2mm 3mm; display: flex; flex-direction: column; justify-content: center; align-items: center; overflow: hidden; page-break-inside: avoid; ${sheet ? '' : 'page-break-after: always;'} }
.t { font-size: 8.5pt; font-weight: bold; text-align: center; line-height: 1.1; max-height: 2.3em; overflow: hidden; width: 100%; }
.s { font-size: 7.5pt; text-align: center; line-height: 1.1; }
.bc { width: 92%; height: 10mm; margin: 1mm 0 0.5mm; } .bc svg { width: 100%; height: 100%; display: block; }
.n { font-size: 7.5pt; letter-spacing: 1px; }
</style></head><body><div class="wrap">${all}</div></body></html>`
}

export function printLabels(labels, layout) {
  const html = labelsHtml(labels, layout)
  const frame = document.createElement('iframe')
  frame.setAttribute('aria-hidden', 'true')
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0'
  document.body.appendChild(frame)
  frame.onload = () => {
    try { frame.contentWindow.focus(); frame.contentWindow.print() } finally { setTimeout(() => frame.remove(), 1500) }
  }
  frame.srcdoc = html
}

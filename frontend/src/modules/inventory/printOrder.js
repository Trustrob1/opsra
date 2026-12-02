/**
 * frontend/src/modules/inventory/printOrder.js
 * PO-2 — sending a purchase order to the supplier: a printable page (print it or "Save as PDF"), a WhatsApp message and an email.
 * WhatsApp and email open the person's own app with the message filled in; they press send. Opsra does not send anything itself.
 */
import { escHtml, printHtml } from './printFrame'

const money = (n) => `₦${Number(n || 0).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const day = (v) => (v ? new Date(`${String(v).slice(0, 10)}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '')
const size = (i) => (i.variant ? ` - ${i.variant}` : '')

export function orderHtml(order, business = '') {
  const rows = order.items.map((i, n) => `<tr><td>${n + 1}</td><td><b>${escHtml(i.title)}</b>${i.variant ? `<div class="s">${escHtml(i.variant)}</div>` : ''}</td>`
    + `<td class="r">${i.qty_ordered}</td><td class="r">${i.unit_cost != null ? money(i.unit_cost) : ''}</td><td class="r">${i.unit_cost != null ? money(i.unit_cost * i.qty_ordered) : ''}</td></tr>`).join('')
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escHtml(order.number)}</title><style>
@page { size: A4; margin: 14mm; } * { box-sizing: border-box; }
body { font-family: Arial, sans-serif; color: #111; font-size: 11pt; margin: 0; }
.top { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 8mm; } h1 { margin: 0; font-size: 20pt; } .biz { font-size: 13pt; font-weight: bold; }
.box { display: flex; gap: 10mm; margin-bottom: 7mm; } .box div { flex: 1; border: 1px solid #bbb; padding: 3mm 4mm; border-radius: 2mm; } .lab { font-size: 8.5pt; color: #555; text-transform: uppercase; letter-spacing: .5px; }
table { width: 100%; border-collapse: collapse; } th { text-align: left; border-bottom: 2px solid #111; padding: 2mm; font-size: 9.5pt; } td { border-bottom: 1px solid #ccc; padding: 2.5mm 2mm; vertical-align: top; } .r { text-align: right; } .s { color: #444; font-size: 9.5pt; }
.tot { text-align: right; font-size: 13pt; font-weight: bold; margin-top: 5mm; } .note { margin-top: 6mm; font-size: 10pt; }
</style></head><body>
<div class="top"><div><h1>Purchase order</h1><div>${escHtml(order.number)}</div></div><div class="biz">${escHtml(business)}</div></div>
<div class="box"><div><div class="lab">To</div><b>${escHtml(order.supplier_name || '')}</b>${order.supplier_phone ? `<div>${escHtml(order.supplier_phone)}</div>` : ''}</div>
<div><div class="lab">Deliver to</div><b>${escHtml(order.location_name || '')}</b>${order.expected_date ? `<div>Expected ${escHtml(day(order.expected_date))}</div>` : ''}</div>
<div><div class="lab">Date</div><b>${escHtml(day(order.ordered_at || order.created_at))}</b></div></div>
<table><thead><tr><th>#</th><th>Item</th><th class="r">Qty</th><th class="r">Unit cost</th><th class="r">Amount</th></tr></thead><tbody>${rows}</tbody></table>
<div class="tot">Total ${money(order.total)}</div>
${order.note ? `<div class="note"><b>Note:</b> ${escHtml(order.note)}</div>` : ''}
</body></html>`
}

export const printOrder = (order, business) => printHtml(orderHtml(order, business))

export function orderText(order, business = '') {
  const lines = order.items.map((i) => `- ${i.qty_ordered} x ${i.title}${size(i)}${i.unit_cost != null ? ` @ ${money(i.unit_cost)}` : ''}`)
  return [`Purchase order ${order.number}${business ? ` from ${business}` : ''}`, '', ...lines, '', `Total: ${money(order.total)}`,
    `Deliver to: ${order.location_name}${order.expected_date ? `, expected ${day(order.expected_date)}` : ''}`, ...(order.note ? ['', order.note] : [])].join('\n')
}

/** wa.me wants digits with the country code. A Nigerian number written 0803... becomes 234803... */
export function waDigits(phone) {
  const d = String(phone || '').replace(/\D/g, '')
  if (!d) return ''
  if (d.startsWith('00')) return d.slice(2)
  if (d.startsWith('0') && d.length === 11) return `234${d.slice(1)}`
  return d
}
export const whatsappLink = (order, business) => `https://wa.me/${waDigits(order.supplier_phone)}?text=${encodeURIComponent(orderText(order, business))}`
export const mailLink = (order, business) => `mailto:${encodeURIComponent(order.supplier_email || '')}?subject=${encodeURIComponent(`Purchase order ${order.number}${business ? ` - ${business}` : ''}`)}&body=${encodeURIComponent(orderText(order, business))}`

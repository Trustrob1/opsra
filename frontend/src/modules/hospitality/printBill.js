/**
 * frontend/src/modules/hospitality/printBill.js
 * HOSP-6b — the guest's bill and the kitchen / bar slip, on the device's 80 or 58 mm roll (opens the browser's print dialog).
 */
import { printHtml, escHtml } from '../inventory/printFrame'
import { naira } from '../inventory/stockUi'
import { toNaira } from '../../services/hospitality.service'
import { paperWidth } from '../invoices/printSlip'   // PRINT-SET-1
import useAuthStore from '../../store/authStore'       // PROCESSED-BY-1

const money = (kobo) => naira(toNaira(kobo))
const css = () => `body{font-family:Arial,Helvetica,sans-serif;width:${paperWidth() === 58 ? 48 : 72}mm;margin:0 auto;padding:4mm 0;color:#000;font-size:12px}
h1{font-size:15px;margin:0 0 2px;text-align:center}.c{text-align:center}.m{color:#444;font-size:11px}
table{width:100%;border-collapse:collapse}td{padding:2px 0;vertical-align:top}.r{text-align:right;white-space:nowrap}
hr{border:0;border-top:1px dashed #000;margin:6px 0}.t td{font-weight:700;font-size:14px;padding-top:4px}@page{margin:0}`
const where = (o) => (o.table_name ? `Table ${o.table_name}` : o.outlet === 'bar' ? 'Bar' : o.outlet === 'room_service' ? 'Room service' : 'Restaurant')

export function printBill(order) {
  const live = (order.lines || []).filter((l) => l.status !== 'void')
  const rows = live.map((l) => `<tr><td>${escHtml(l.quantity)} × ${escHtml(l.name)}${l.comp ? `<div class="m">${l.note?.startsWith('Free coin offer') ? 'Free coin offer' : 'Complimentary'}</div>` : ''}${l.note && !l.note.startsWith('Free coin offer') ? `<div class="m">${escHtml(l.note)}</div>` : ''}</td><td class="r">${money(l.amount_kobo)}</td></tr>`).join('')
  const off = order.discount_kobo > 0 ? `<tr><td>Discount</td><td class="r">-${money(order.discount_kobo)}</td></tr>` : ''
  const charges = off + (order.charges || []).map((c) => `<tr><td>${escHtml(c.name)} ${escHtml(c.percent)}%${c.inclusive ? ' (included)' : ''}</td><td class="r">${money(c.amount_kobo)}</td></tr>`).join('')
  const owed = order.free_coins_owed > 0 ? `<div class="c"><b>${escHtml(order.free_coins_owed)} free game coin${order.free_coins_owed > 1 ? 's' : ''} owed to you</b></div>` : ''   // COINS-2
  const paid = order.status === 'paid' ? `<div class="c m">Paid${order.method ? ` by ${escHtml(String(order.method).replace('_', ' '))}` : ''}${order.receipt_number ? ` · Receipt ${escHtml(order.receipt_number)}` : ''}</div>`
    : order.status === 'charged' ? '<div class="c m">Charged to room</div>' : ''
  // PROCESSED-BY-1: a paid bill names who took the money; before that, who printed it
  const me = useAuthStore.getState().user?.full_name
  const by = order.status === 'paid' && order.processed_by ? `<div class="c m">Processed by ${escHtml(order.processed_by)}</div>`
    : me ? `<div class="c m">Printed by ${escHtml(me)}</div>` : ''
  printHtml(`<!doctype html><html><head><meta charset="utf-8"><style>${css()}</style></head><body>
<h1>${escHtml(order.property_name || '')}</h1><div class="c m">Order #${escHtml(order.number)} · ${escHtml(where(order))}${order.guest_name ? ` · ${escHtml(order.guest_name)}` : ''}</div>
<div class="c m">${order.status === 'paid' && order.settled_at ? 'Paid ' : ''}${escHtml(new Date((order.status === 'paid' && order.settled_at) || order.opened_at || Date.now()).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }))}</div><hr>
<table>${rows}</table><hr>
<table><tr><td>Subtotal</td><td class="r">${money(order.subtotal_kobo)}</td></tr>${charges}<tr class="t"><td>Total</td><td class="r">${money(order.total_kobo)}</td></tr></table>
<hr>${owed}${paid}${by}<div class="c m">Thank you</div></body></html>`)
}

/** The slip for the kitchen or bar: what has been sent and is still being worked on. No prices. */
export function printSlip(order) {
  const live = (order.lines || []).filter((l) => ['sent', 'preparing', 'ready'].includes(l.status))
  const rows = live.map((l) => `<tr><td style="font-size:14px;font-weight:700">${escHtml(l.quantity)} × ${escHtml(l.name)}${l.note ? `<div class="m" style="font-weight:400">${escHtml(l.note)}</div>` : ''}</td></tr>`).join('')
  printHtml(`<!doctype html><html><head><meta charset="utf-8"><style>${css()}</style></head><body>
<h1>${escHtml(where(order))}</h1><div class="c m">Order #${escHtml(order.number)}${order.guest_name ? ` · ${escHtml(order.guest_name)}` : ''} · ${escHtml(new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }))}</div>${order.note ? `<div class="c">${escHtml(order.note)}</div>` : ''}<hr>
<table>${rows}</table></body></html>`)
}

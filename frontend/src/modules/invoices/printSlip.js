/**
 * frontend/src/modules/invoices/printSlip.js
 * RECEIPT-1 — prints the 80 mm till slip: fetches the slip HTML, puts it in a hidden frame and opens the print dialog.
 * Works with any 80 mm thermal printer that is set up as a normal printer on the computer.
 * PRINT-AUTO-1 — the dialog opens by itself after a payment, unless this device has switched that off.
 */
import { getReceiptSlip } from '../../services/invoices.service'

const KEY = 'opsra_auto_print'
export const autoPrintOn = () => { try { return localStorage.getItem(KEY) !== 'off' } catch { return true } }
export const setAutoPrint = (on) => { try { localStorage.setItem(KEY, on ? 'on' : 'off') } catch { /* storage blocked: stays on */ } }

/** Several receipts (a payment shared across rooms) go into one document, each on its own slip. */
export function joinSlips(pages) {
  const body = (h) => (h.match(/<body>([\s\S]*)<\/body>/) || ['', ''])[1]
  const rest = pages.slice(1).map((h) => `<div style="page-break-before:always">${body(h)}</div>`).join('')
  return pages.length > 1 ? pages[0].replace('</body>', () => `${rest}</body>`) : pages[0]
}

function show(html) {
  const frame = document.createElement('iframe')
  frame.setAttribute('aria-hidden', 'true')
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0'
  document.body.appendChild(frame)
  const gone = () => { setTimeout(() => frame.remove(), 1500) }
  frame.onload = () => {
    try { frame.contentWindow.focus(); frame.contentWindow.print() } finally { gone() }
  }
  frame.srcdoc = html
}

export async function printSlip(receiptId, copy = false) {
  const r = await getReceiptSlip(receiptId, copy)
  show(r.html)
}

const printed = new Set()   // a screen drawn twice must not print twice

/** Call after a payment is saved, with one receipt id or several. Never fails the payment: the print button stays on screen. */
export async function autoPrint(ids) {
  const list = [].concat(ids || []).filter((id) => id && !printed.has(id))
  if (!list.length || !autoPrintOn()) return
  list.forEach((id) => printed.add(id))
  try {
    const pages = await Promise.all(list.map((id) => getReceiptSlip(id, false)))
    show(joinSlips(pages.map((p) => p.html)))
  } catch { list.forEach((id) => printed.delete(id)) }
}

/**
 * frontend/src/modules/invoices/printSlip.js
 * RECEIPT-1 — prints the 80 mm till slip: fetches the slip HTML, puts it in a hidden frame and opens the print dialog.
 * Works with any 80 mm thermal printer that is set up as a normal printer on the computer.
 */
import { getReceiptSlip } from '../../services/invoices.service'

export async function printSlip(receiptId, copy = false) {
  const r = await getReceiptSlip(receiptId, copy)
  const frame = document.createElement('iframe')
  frame.setAttribute('aria-hidden', 'true')
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0'
  document.body.appendChild(frame)
  const gone = () => { setTimeout(() => frame.remove(), 1500) }
  frame.onload = () => {
    try { frame.contentWindow.focus(); frame.contentWindow.print() } finally { gone() }
  }
  frame.srcdoc = r.html
}

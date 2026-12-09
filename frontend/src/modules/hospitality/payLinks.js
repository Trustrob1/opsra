/**
 * frontend/src/modules/hospitality/payLinks.js
 * BOOKING-FLOW-2 — open WhatsApp, the SMS app or the email app with a guest's payment details already typed in.
 * The front desk presses send there; Opsra never sends these by itself.
 */
export const VIA = [['whatsapp', 'WhatsApp'], ['sms', 'SMS'], ['email', 'Email']]

export function whatsappNumber(phone) {
  let n = String(phone || '').replace(/\D/g, '')
  if (n.startsWith('00')) n = n.slice(2)
  else if (n.startsWith('0')) n = `234${n.slice(1)}`          // a Nigerian number typed the local way
  return n
}

/** The link for one guest, or null when we have nothing to send it to (no phone for WhatsApp/SMS, no email for email). */
export function sendLink(via, row) {
  const text = row.message || ''
  if (via === 'email') return row.email ? `mailto:${row.email}?subject=${encodeURIComponent(row.subject || 'Your room')}&body=${encodeURIComponent(text)}` : null
  if (!row.phone) return null
  if (via === 'sms') return `sms:${String(row.phone).replace(/[^\d+]/g, '')}?&body=${encodeURIComponent(text)}`
  const n = whatsappNumber(row.phone)
  return n.length >= 8 ? `https://wa.me/${n}?text=${encodeURIComponent(text)}` : null
}

/** Which way to send this guest: the one chosen, else whichever contact they have. */
export function bestVia(preferred, row) {
  const order = [preferred, 'whatsapp', 'sms', 'email'].filter(Boolean)
  return order.find((v) => sendLink(v, row)) || null
}

/** Words that tell the front desk a typed phone or email cannot work, or '' when it is fine (or empty). */
export function contactProblem(raw) {
  const s = String(raw || '').trim()
  if (!s) return ''
  if (s.includes('@')) return /^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(s) ? '' : 'That email address does not look right.'
  const n = s.replace(/\D/g, '').length
  return n >= 10 && n <= 15 ? '' : 'That phone number does not look right. Check the digits.'
}

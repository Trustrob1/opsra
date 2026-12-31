/**
 * frontend/src/utils/salesContact.js - the one number for every "call us" and "WhatsApp us" on the public pages,
 * and the partner code that stays with a visitor (PARTNER-SIGNUP-2b) so the partner still gets the credit if they sign up later.
 */
export const SALES_WA = '2348109374720'
export const SALES_TEL = '+2348109374720'
export const SALES_DISPLAY = '0810 937 4720'

const KEY = 'opsra_partner_code'
const KEEP_MS = 90 * 24 * 60 * 60 * 1000

export function rememberPartner(code, name) {
  try { window.localStorage.setItem(KEY, JSON.stringify({ code, name, at: Date.now() })) } catch { /* private browsing */ }
}

/** The partner this visitor came through, or null. */
export function recallPartnerDetails() {
  try {
    const saved = JSON.parse(window.localStorage.getItem(KEY))
    return saved && saved.code && Date.now() - saved.at < KEEP_MS ? { code: String(saved.code), name: saved.name ? String(saved.name) : '' } : null
  } catch { return null }
}

export function recallPartner() {
  return recallPartnerDetails()?.code || ''
}

export function forgetPartner() {
  try { window.localStorage.removeItem(KEY) } catch { /* private browsing */ }
}

/** A WhatsApp link to us. The partner code, when there is one, goes into the message. */
export function salesWaLink(text) {
  const code = recallPartner()
  return `https://wa.me/${SALES_WA}?text=${encodeURIComponent(code ? `${text}\nPartner code: ${code}` : text)}`
}

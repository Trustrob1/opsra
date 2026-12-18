/**
 * frontend/src/pages/stayTopupLogic.js
 * ONLINE-TOPUP-1 - the small rules behind "Add money", kept apart from the screen so they can be tested. Money is kobo.
 * There is no fixed limit: the hotel sets the smallest amount, and may set a largest one (null = no limit).
 */

// "50,000" or "₦50000.50" -> kobo, or null when it is not a number
export const nairaToKobo = (text) => {
  const s = String(text ?? '').replace(/[₦,\s]/g, '')
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null
  return Math.round(Number(s) * 100)
}

export const naira = (kobo) => `₦${(Number(kobo || 0) / 100).toLocaleString('en-NG', { maximumFractionDigits: 2 })}`

// what to tell the guest about an amount, or '' when it is fine to continue
export const amountProblem = (kobo, rules) => {
  if (kobo == null) return 'Enter how much you want to add.'
  if (kobo < Number(rules?.min_kobo || 0)) return `The smallest amount is ${naira(rules.min_kobo)}.`
  if (rules?.max_kobo && kobo > Number(rules.max_kobo)) return `The most you can add at once is ${naira(rules.max_kobo)}.`
  return ''
}

// the waiting top-ups (a card payment not finished, or a transfer not confirmed yet)
export const waitingTopups = (items) => (items || []).filter((x) => x.status === 'pending')

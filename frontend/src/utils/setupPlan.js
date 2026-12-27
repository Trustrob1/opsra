// HOTEL-SETUP-PLAN-1: the money and row helpers of the set-up review screen. Nothing here ever invents a price.

/** "35,000" -> 3500000 kobo. Blank or unreadable -> null (still missing). */
export function toKoboOrNull(text) {
  const s = String(text ?? '').replace(/[₦,\s]/g, '')
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null
  return Math.round(Number(s) * 100)
}

export const nairaText = (kobo) => (kobo === null || kobo === undefined ? '' : (kobo / 100).toLocaleString('en-NG', { maximumFractionDigits: 2 }))

/** "12" -> 12, anything else -> null. */
export function toCountOrNull(text) {
  const s = String(text ?? '').trim()
  return /^\d+$/.test(s) ? Number(s) : null
}

const MONEY = ['price_kobo', 'deposit_kobo']
const COUNTS = ['count', 'start', 'max_guests']

/** Saved rows -> what the inputs hold (text). */
export const toDraft = (row) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k,
  MONEY.includes(k) ? nairaText(v) : COUNTS.includes(k) ? (v ?? '').toString() : v]))

/** What the inputs hold -> what is saved. */
export const fromDraft = (row) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k,
  MONEY.includes(k) ? toKoboOrNull(v) : COUNTS.includes(k) ? toCountOrNull(v) : v]))

/** A price that was typed but can't be read, so the owner is told instead of it being dropped. */
export const badMoney = (row) => MONEY.some((k) => String(row[k] ?? '').trim() !== '' && toKoboOrNull(row[k]) === null)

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

const nameKey = (r) => String(r.name ?? '').trim().toLowerCase()

/** Lines read from a file join the lines on screen: a same name updates that line (a blank cell changes nothing), and
 *  lines nobody typed into are dropped. */
export function mergeRows(current, incoming, blank) {
  const out = current.filter((r) => Object.keys(blank).some((k) => String(r[k] ?? '') !== String(blank[k])))
  for (const row of incoming.map(toDraft)) {
    const i = out.findIndex((r) => nameKey(r) && nameKey(r) === nameKey(row))
    if (i < 0) out.push({ ...blank, ...row })
    else out[i] = { ...out[i], ...Object.fromEntries(Object.entries(row).filter(([, v]) => v !== '' && v !== null)) }
  }
  return out
}

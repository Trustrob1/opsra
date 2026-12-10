/** ACCOUNTS-1 — small pure helpers (tested in accountsMoney.test.mjs). */

// Whole naira without ".00"; kobo only when there is some.
export const money = (n) => {
  const v = Number(n || 0)
  const whole = Math.abs(v - Math.round(v)) < 0.005
  return `${v < 0 ? '−' : ''}₦${Math.abs(v).toLocaleString('en-NG', { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2 })}`
}

// What the person types in an amount box: digits and one dot, at most two decimals.
export const cleanAmount = (v) => {
  const s = String(v || '').replace(/[^\d.]/g, '')
  const [a, ...rest] = s.split('.')
  return rest.length ? `${a}.${rest.join('').slice(0, 2)}` : a
}

export const withCommas = (v) => {
  if (!v) return ''
  const [a, b] = String(v).split('.')
  const whole = a.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return b === undefined ? whole : `${whole}.${b}`
}

export const shortDay = (v) => {
  if (!v) return ''
  const d = new Date(`${String(v).slice(0, 10)}T00:00:00`)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
}

export const pageText = (offset, size, total) => (total ? `${offset + 1} to ${Math.min(offset + size, total)} of ${total}` : '0')

/** LAUNDRY-2: money, dates and the on-screen estimate. The server works out the real price of an order. */
export const naira = (n) => `₦${Number(n || 0).toLocaleString('en-NG', { maximumFractionDigits: 2 })}`

const atNoon = (iso) => new Date(`${iso}T12:00:00`)
export const dayName = (iso) => (iso ? atNoon(iso).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }) : '')
export const dayChoice = (iso, i) => (i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : atNoon(iso).toLocaleDateString('en-GB', { weekday: 'long' }))
export const addDays = (iso, n) => {
  const d = atNoon(iso)
  d.setDate(d.getDate() + Number(n))
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** One item's price with the chosen ironing and starch; null = priced after we see it. */
export const unitPrice = (s, c) => {
  if (s.price === null || s.price === undefined) return null
  const starch = c.starch && c.starch !== 'none' ? Number(s[`${c.starch}_starch`] || 0) : 0
  const less = c.ironing === false ? Number(s.no_iron_less || 0) : 0
  return Math.max(0, Number(s.price) + starch - less)
}

export const hasChoices = (s) => ['no_iron_less', 'light_starch', 'heavy_starch'].some((k) => s[k] !== null && s[k] !== undefined)

export const choiceText = (c) => [c.ironing === false ? 'No ironing' : null,
  c.starch === 'light' ? 'Light starch' : c.starch === 'heavy' ? 'Heavy starch' : null].filter(Boolean).join(', ')

/** The whole estimate, worked out the same way the server does it. */
export function estimate(page, cart, speedKey, areaName) {
  const lines = page.services.filter((s) => cart[s.id]?.qty > 0).map((s) => {
    const c = cart[s.id]
    const unit = unitPrice(s, c)
    return { ...c, id: s.id, name: s.name, at_customer: s.at_customer, unit, total: unit === null ? null : unit * c.qty }
  })
  const take = lines.filter((l) => !l.at_customer)
  const visit = lines.filter((l) => l.at_customer)
  const pieces = lines.reduce((n, l) => n + l.qty, 0)
  const items = lines.reduce((n, l) => n + (l.total || 0), 0)
  const taken = take.reduce((n, l) => n + (l.total || 0), 0)
  const speed = page.speeds.find((s) => s.key === speedKey) || page.speeds[0]
  const speedFee = take.length ? Math.round(taken * Number(speed?.percent || 0)) / 100 : 0
  const area = page.areas.find((a) => a.name === areaName)
  const delivery = take.length && area ? Number(area.fee || 0) : 0
  const visitFee = visit.length ? Number(page.visit_fee || 0) : 0
  const total = items + speedFee + visitFee + (page.delivery_fee_to === 'laundry' ? delivery : 0)
  return { lines, take, visit, pieces, items, taken, speed, speedFee, delivery, visitFee, total, quote: lines.some((l) => l.total === null) }
}

/** Category -> [icon, short name]. */
export const CATEGORY = {
  'Bedding & linen': ['bed', 'Bedding'], 'Native wear': ['native', 'Native'], 'General clothing': ['shirt', 'Clothing'],
  Accessories: ['shoe', 'Accessories'], 'Heavy duty cleaning': ['sofa', 'Heavy duty'],
}

// SHORT-STAY-2: times, prices and words for rooms sold by the hour (kept apart so they can be tested). The server decides what is vacant.
const HOUR = 3600000
const plural = (n, one) => `${n} ${n === 1 ? one : `${one}s`}`

export const isHours = (r) => r?.kind === 'hours'
export const clockText = (iso) => new Date(iso).toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true }).toLowerCase()
export const dayText = (iso) => new Date(iso).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString()

/** "today 2:00 pm", "tomorrow 2:00 pm" or "Fri 25 Dec, 2:00 pm". */
export function whenText(iso, now = new Date()) {
  if (sameDay(iso, now)) return clockText(iso)
  if (sameDay(iso, new Date(now.getTime() + 24 * HOUR))) return `tomorrow ${clockText(iso)}`
  return `${dayText(iso)}, ${clockText(iso)}`
}

export const hoursBetween = (a, b) => Math.round((new Date(b) - new Date(a)) / HOUR * 10) / 10
export const hoursText = (r) => plural(hoursBetween(r.start_at, r.end_at), 'hour')
export const timeRange = (r) => `${clockText(r.start_at)} to ${clockText(r.end_at)}`
export const stayRange = (r) => `${dayText(r.start_at)}, ${timeRange(r)}`

export const minutesOver = (r, now = Date.now()) => (isHours(r) && r.end_at ? Math.max(0, Math.floor((now - new Date(r.end_at).getTime()) / 60000)) : 0)
export const overText = (minutes) => (minutes < 60 ? `${minutes} min over` : `${Math.floor(minutes / 60)} h ${minutes % 60} min over`)

export const planLength = (p) => (p.mode === 'per_hour' ? (p.min_hours === p.max_hours ? plural(p.min_hours, 'hour') : `${p.min_hours} to ${p.max_hours} hours`) : plural(p.hours, 'hour'))

/** The lowest price set for a plan, or null when it has none. */
export const lowestPrice = (p) => (p.prices?.length ? Math.min(...p.prices.map((x) => Number(x.price_kobo))) : null)
export const typePrice = (p, typeId) => p.prices?.find((x) => String(x.unit_type_id) === String(typeId) && !x.unit_id)?.price_kobo ?? null

const num = (v) => (String(v ?? '').trim() === '' ? null : Number(v))
const kobo = (naira) => Math.round(Number(naira) * 100)

export const emptyPlan = () => ({ name: '', mode: 'fixed', hours: '3', min_hours: '1', max_hours: '6', deposit: '', types: {}, rooms: [] })

export function planForm(p) {
  return {
    name: p.name, mode: p.mode, hours: String(p.hours ?? 3), min_hours: String(p.min_hours ?? 1), max_hours: String(p.max_hours ?? 6),
    deposit: p.deposit_kobo ? String(p.deposit_kobo / 100) : '',
    types: Object.fromEntries((p.prices || []).filter((x) => !x.unit_id).map((x) => [x.unit_type_id, String(x.price_kobo / 100)])),
    rooms: (p.prices || []).filter((x) => x.unit_id).map((x) => ({ unit_id: x.unit_id, price: String(x.price_kobo / 100) })),
  }
}

/** What is wrong with a plan form, or ''. */
export function planProblem(f) {
  if (!f.name.trim()) return 'Give the plan a name.'
  const whole = (v) => { const n = num(v); return Number.isInteger(n) && n >= 1 && n <= 23 }
  if (f.mode === 'fixed' && !whole(f.hours)) return 'Enter the number of hours, from 1 to 23.'
  if (f.mode === 'per_hour' && (!whole(f.min_hours) || !whole(f.max_hours))) return 'Enter the fewest and most hours, from 1 to 23.'
  if (f.mode === 'per_hour' && Number(f.max_hours) < Number(f.min_hours)) return 'The most hours cannot be fewer than the fewest.'
  const prices = [...Object.values(f.types), ...f.rooms.map((r) => r.price)].filter((v) => num(v) !== null)
  if (!prices.length) return 'Enter a price for at least one room type.'
  if (prices.some((v) => !(num(v) >= 0))) return 'Prices must be 0 or more.'
  if (f.rooms.some((r) => !r.unit_id || num(r.price) === null)) return 'Choose a room and a price for each one-room price, or remove it.'
  return ''
}

export const planBody = (f) => ({
  name: f.name.trim(), mode: f.mode, deposit_kobo: num(f.deposit) === null ? 0 : kobo(f.deposit),
  ...(f.mode === 'fixed' ? { hours: Number(f.hours) } : { min_hours: Number(f.min_hours), max_hours: Number(f.max_hours) }),
})

export const priceRows = (f) => [
  ...Object.entries(f.types).filter(([, v]) => num(v) !== null).map(([unit_type_id, v]) => ({ unit_type_id, price_kobo: kobo(v) })),
  ...f.rooms.map((r) => ({ unit_id: r.unit_id, price_kobo: kobo(r.price) })),
]

// SHORT-STAY-3: the one-line price ("2 hours cost N20,000") covers a property with no plan, or one fixed plan with no one-room price.
export function simplePrice(plans, typeIds) {
  const p = plans[0]
  if (plans.length > 1 || (p && (p.mode !== 'fixed' || (p.prices || []).some((x) => x.unit_id)))) return null
  if (!p) return { id: null, name: 'Short stay', hours: '2', deposit: '', price: '', byType: false, types: {} }
  const form = planForm(p)
  const values = typeIds.map((id) => form.types[id] ?? '')
  const same = values.every((v) => v === values[0])
  return { id: p.id, name: form.name, hours: form.hours, deposit: form.deposit, price: same ? values[0] || '' : '', byType: !same, types: form.types }
}

/** The simple price as the plan form the dialog and the server use. */
export const simpleForm = (s, typeIds) => ({
  name: s.name, mode: 'fixed', hours: s.hours, min_hours: '1', max_hours: '6', deposit: s.deposit, rooms: [],
  types: Object.fromEntries(typeIds.map((id) => [id, s.byType ? s.types[id] ?? '' : s.price])),
})

/** Has the person typed anything that needs saving as a plan? */
export const hasPrice = (s) => (s.byType ? Object.values(s.types).some((v) => num(v) !== null) : num(s.price) !== null)

/** [[hours, naira]] for what a guest pays: the set time, one hour more, three hours more. */
export const examples = (hours, price, extra) => {
  const h = num(hours), p = num(price)
  if (!Number.isInteger(h) || h < 1 || p === null) return []
  return [0, 1, 3].map((n) => [h + n, p + n * (num(extra) || 0)])
}

export const totalFor = (plan, priceKobo, hours) => (plan.mode === 'per_hour' ? priceKobo * hours : priceKobo)

/** When a stay starting now (or at `day` `time`) would end. */
export function endsAt(hours, day, time, now = new Date()) {
  const start = day && time ? new Date(`${day}T${time}:00`) : now
  return new Date(start.getTime() + hours * HOUR)
}

// SHORT-STAY-2b: the front desk's countdown and day timeline
export function durationText(mins) {
  const m = Math.max(0, Math.round(mins))
  const h = Math.floor(m / 60)
  return h ? (m % 60 ? `${h} h ${m % 60} min` : `${h} h`) : `${m} min`
}

export function countdown(stay, now = Date.now()) {
  const start = new Date(stay.start_at).getTime(), end = new Date(stay.end_at).getTime()
  const left = Math.ceil((end - now) / 60000)
  const over = now > end
  const pct = Math.min(100, Math.max(0, Math.round(((now - start) / Math.max(1, end - start)) * 100)))
  return { over, soon: !over && left <= 30, pct, label: over ? `${durationText((now - end) / 60000)} over` : `${durationText(left)} left` }
}

/** Hours from the start of the day that the timeline covers: 12 pm to 10 pm, widened to fit every bar. */
export function timelineRange(rooms, dayStart) {
  const zero = new Date(dayStart).getTime()
  const at = (t) => (new Date(t).getTime() - zero) / 3600000
  let from = 12, to = 22
  for (const room of rooms) for (const b of room.bars) {
    if (b.kind === 'night') continue          // a night fills the day: it does not stretch the scale
    from = Math.min(from, Math.floor(at(b.from)))
    to = Math.max(to, Math.ceil(at(b.to)))
  }
  return [Math.max(0, from), Math.min(24, to)]
}

export const hourLabel = (h) => `${h % 12 || 12} ${h % 24 < 12 ? 'am' : 'pm'}`

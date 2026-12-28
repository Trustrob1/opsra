import { roomLabel } from './roomName.js'
// LEDGER-1: the bill as a dated list with a running "money left", worked out from the booking and its folio (kept apart so it can be tested).
const ENDED = ['cancelled', 'no_show']
const day = (v) => String(v).slice(0, 10)
const short = (d) => new Date(`${d}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
const nightAt = (d) => new Date(`${d}T23:59:00`).getTime()
const ngn = (kobo) => `₦${(kobo / 100).toLocaleString('en-NG')}`
const naira = (p) => Math.round(Number(p.amount) * 100)

/** r: the booking, f: its folio, today: 'YYYY-MM-DD'. Returns { rows, ahead } (money in kobo). */
export function statement(r, f, today, deposit) {
  const live = !ENDED.includes(r.status) && r.status !== 'checked_out'
  let nights = ENDED.includes(r.status) ? [] : (r.nightly_rates || []).map((n) => ({ date: day(n.date), kobo: Number(n.rate_kobo) || 0 }))
  const priced = nights.reduce((s, n) => s + n.kobo, 0)
  const whole = !ENDED.includes(r.status) && priced !== f.room_kobo        // prices that do not add up night by night: one line
  if (whole) nights = [{ date: day(r.check_in), kobo: f.room_kobo, label: r.kind === 'hours' ? `${roomLabel(r.unit_number)}, short stay` : `Room, ${r.nights} night${r.nights === 1 ? '' : 's'}` }]
  const inside = r.status === 'checked_in'                                 // TONIGHT-1: once the guest is in, tonight counts as used
  const slept = nights.filter((n) => !live || n.date < today || (inside && n.date === today) || whole)
  const ahead = nights.filter((n) => !slept.includes(n))

  const rows = []
  // HOTEL-OPENING-1: the nights from before the hotel used Opsra are one line, and what was paid then is another
  const since = r.opening?.from
  const before = since && !whole ? slept.filter((n) => n.date < since) : []
  if (before.length) {
    const last = before[before.length - 1].date
    const same = before.every((n) => n.kobo === before[0].kobo)
    rows.push({ key: 'before', at: nightAt(last), date: last, charge: before.reduce((t, n) => t + n.kobo, 0), paid: 0,
      title: `Before Opsra: ${before.length === 1 ? `1 night, ${short(last)}` : `${before.length} nights, ${short(before[0].date)} to ${short(last)}`}`,
      sub: same ? `${before.length} × ${ngn(before[0].kobo)}` : undefined })
  }
  if (f.opening_paid_kobo > 0 && since) {
    const at = before.length ? nightAt(before[before.length - 1].date) + 1000 : new Date(`${since}T00:00:00`).getTime()
    rows.push({ key: 'before-paid', at, date: since, title: 'Paid before Opsra', charge: 0, paid: f.opening_paid_kobo })
  }
  slept.filter((n) => !before.includes(n)).forEach((n) => rows.push({ key: `n-${n.date}`, at: nightAt(n.date), date: n.date, title: n.label || `${roomLabel(r.unit_number)}, night of ${short(n.date)}`, charge: n.kobo, paid: 0 }))
  for (const e of f.entries || []) {
    if (e.voided_at) continue
    const base = { key: `e-${e.id}`, at: new Date(e.created_at).getTime(), date: day(e.created_at), entry: e }
    if (e.kind === 'extra') rows.push({ ...base, title: e.description, charge: e.amount_kobo, paid: 0 })
    else if (e.kind === 'discount') rows.push({ ...base, title: `Discount: ${e.description}`, charge: -e.amount_kobo, paid: 0 })
    else rows.push({ ...base, title: 'Money returned', sub: [e.description, e.payment_account_label].filter(Boolean).join(' · '), charge: 0, paid: -e.amount_kobo })
  }
  // CAUTION-4: the deposit is money the guest handed over, shown as paid in and then set aside
  // JOIN-STAY-2: a stay made of two bookings can hold two deposits, each handed over with its own payment
  const deposits = (deposit?.parts || (deposit ? [deposit] : [])).filter((d) => d.ledger_kobo > 0)
  const took = new Map()
  for (const p of f.payments || []) {
    if (p.voided_at) continue
    const advance = /^advance/i.test(p.description || '')
    const with_ = deposits.filter((d) => d.receipt_id === p.id)
    const held = with_.reduce((n, d) => n + d.ledger_kobo, 0)
    const withIt = held > 0
    with_.forEach((d) => took.set(d, day(p.paid_at)))
    rows.push({ key: `p-${p.id}`, at: new Date(p.paid_at).getTime(), date: day(p.paid_at), payment: p, charge: 0, paid: naira(p) + (withIt ? held : 0),
      title: `${advance ? 'Advance' : 'Payment'} · ${String(p.method).replace('_', ' ')}`,
      sub: [p.number, p.payment_account_label, withIt ? `bill ${ngn(naira(p))} + caution deposit ${ngn(held)}` : ''].filter(Boolean).join(' · ') })
  }
  deposits.forEach((d, i) => {
    let on = took.get(d)
    if (!on) {                                                             // handed over on its own: its own line
      on = day(d.received_at)
      rows.push({ key: i ? `dep-in-${i}` : 'dep-in', at: new Date(d.received_at).getTime(), date: on, charge: 0, paid: d.ledger_kobo,
        title: d.opening ? 'Caution deposit held before Opsra' : `Caution deposit paid · ${String(d.method).replace('_', ' ')}`,
        sub: d.payment_account_label || undefined })
    }
    rows.push({ key: i ? `dep-held-${i}` : 'dep-held', at: nightAt(on) + 59000, date: on, title: 'Caution deposit (refundable)', charge: d.ledger_kobo, paid: 0 })
  })
  rows.sort((a, b) => a.at - b.at)
  let left = 0
  rows.forEach((x) => { left += x.paid - x.charge; x.left = left })
  const coming = ahead.map((n) => { left -= n.kobo; return { key: `a-${n.date}`, date: n.date, title: `${roomLabel(r.unit_number)}, night of ${short(n.date)}`, sub: 'To come', charge: n.kobo, paid: 0, left } })
  return { rows, ahead: coming }
}

/** What the money box at the top says. */
export function headline(f, status) {
  if (f.held_kobo > 0) return { tone: 'held', label: 'Money to return', kobo: f.held_kobo }
  if (ENDED.includes(status)) {                          // the nights are not charged: only what was bought can be owed
    const owed = f.used_kobo - f.net_paid_kobo
    return owed > 0 ? { tone: 'owing', label: 'Still to pay', kobo: owed } : { tone: 'paid', label: f.kept_kobo > 0 ? 'Kept by the hotel' : 'Settled', kobo: f.kept_kobo || 0 }
  }
  if (f.balance_kobo > 0) return { tone: 'owing', label: 'Still to pay', kobo: f.balance_kobo }
  if (['confirmed', 'held', 'checked_in'].includes(status) && f.left_kobo > 0) return { tone: 'left', label: 'Money left', kobo: f.left_kobo }
  return { tone: 'paid', label: 'Settled', kobo: 0 }
}

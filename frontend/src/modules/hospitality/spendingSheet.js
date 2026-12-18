/**
 * frontend/src/modules/hospitality/spendingSheet.js
 * TOPUP-PANEL-1 - shapes the hotel report's spending-money block like an Accounts report sheet: four cards that jump to a section,
 * then collapsible sections with a title, totals and lines. Pure functions (no screen code) so they can be tested.
 */
const naira = (kobo) => `₦${(Number(kobo || 0) / 100).toLocaleString('en-NG', { maximumFractionDigits: 2 })}`
const day = (iso) => new Date(`${String(iso).slice(0, 10)}T00:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`

/** "18 December 2026", "14 to 18 December 2026", "28 November to 4 December 2026". */
export function longRange(from, to) {
  const f = (ymd, o) => new Date(`${ymd}T00:00:00`).toLocaleDateString('en-GB', o)
  if (!from) return ''
  if (!to || from === to) return f(from, { day: 'numeric', month: 'long', year: 'numeric' })
  if (from.slice(0, 7) === to.slice(0, 7)) return `${Number(from.slice(8, 10))} to ${f(to, { day: 'numeric', month: 'long', year: 'numeric' })}`
  if (from.slice(0, 4) === to.slice(0, 4)) return `${f(from, { day: 'numeric', month: 'long' })} to ${f(to, { day: 'numeric', month: 'long', year: 'numeric' })}`
  return `${f(from, { day: 'numeric', month: 'long', year: 'numeric' })} to ${f(to, { day: 'numeric', month: 'long', year: 'numeric' })}`
}

export function hasSpending(sp) {
  return !!sp && (sp.in_kobo > 0 || sp.held_kobo > 0 || sp.to_return_kobo > 0 || sp.returned_kobo > 0 || sp.not_received_kobo > 0)
}

export function spendingSheet(sp) {
  const days = (sp.by_day || []).filter((x) => x.count > 0)
  const cards = [
    { label: 'Money in', value: naira(sp.in_kobo), sub: plural(sp.count || 0, 'top-up', 'top-ups'), section: 'in-by-day' },
    { label: 'By card', value: naira(sp.in_card_kobo), sub: 'Paystack', section: 'in-by-day' },
    { label: 'By bank transfer', value: naira(sp.in_transfer_kobo), sub: 'Confirmed by the desk', section: 'paid-into' },
    { label: 'Held for guests now', value: naira(sp.held_kobo), sub: 'Unspent, guests in the hotel', section: 'held' },
  ]
  const sections = [
    { id: 'in-by-day', title: 'Money in by day', cols: ['Card', 'Bank transfer'], total_mid: naira(sp.in_card_kobo), total: naira(sp.in_transfer_kobo),
      empty: 'No spending money came in during these dates.',
      rows: days.map((x) => ({ id: x.date, label: day(x.date), note: plural(x.count, 'top-up', 'top-ups'), mid: naira(x.card_kobo), value: naira(x.transfer_kobo) })) },
    { id: 'paid-into', title: 'Paid into', cols: ['Top-ups', 'Amount'], total_mid: String(sp.count || 0), total: naira(sp.in_kobo),
      empty: 'Nothing was paid in during these dates.',
      rows: (sp.by_account || []).map((x) => ({ id: x.label, label: x.label, note: '', mid: String(x.count), value: naira(x.kobo) })) },
    { id: 'held', title: 'Held for guests in the hotel', cols: ['Added', 'Still held'], total_mid: '', total: naira(sp.held_kobo),
      empty: 'No guest in the hotel is holding spending money.',
      rows: [...(sp.held || []).map((x) => ({ id: String(x.reservation_id), label: `${x.guest_name || 'Guest'}${x.unit_number ? ` · Room ${x.unit_number}` : ''}`, note: `spent ${naira(x.spent_kobo)}`, mid: naira(x.added_kobo), value: naira(x.held_kobo) })),
        ...(sp.held_more > 0 ? [{ id: 'more', label: `and ${plural(sp.held_more, 'more guest', 'more guests')}`, note: '', mid: '', value: '' }] : [])] },
    { id: 'returned', title: 'Returned and still to return', cols: ['Returned', 'Still to return'], total_mid: naira(sp.returned_kobo), total: naira(sp.to_return_kobo), tone: sp.to_return_kobo > 0 ? 'owed' : '',
      empty: '',
      rows: [{ id: 'ret', label: 'Returned in these dates', note: '', mid: '', value: naira(sp.returned_kobo) },
        { id: 'due', label: 'Still to return to guests', note: 'after a cancellation, or unspent on a stay that has ended', mid: '', value: naira(sp.to_return_kobo), tone: sp.to_return_kobo > 0 ? 'owed' : '' },
        { id: 'nr', label: 'Transfers marked not received', note: 'not counted as money in', mid: '', value: naira(sp.not_received_kobo) }] },
  ]
  return { cards, sections }
}

// LEDGER-4: a booking's events as a timeline, newest first and grouped by day (kept apart so it can be tested).
const TITLE = { long_stay_started: 'Long stay started', long_stay_approved: 'Long stay approved', leaving_date_set: 'Leaving date set', created: 'Booked', moved: 'Room changed', dates_changed: 'Dates changed', cancelled: 'Cancelled', no_show: 'Marked no-show', checked_in: 'Checked in', checked_out: 'Checked out', left_owing: 'Checked out with money owed', check_out_undone: 'Check-out undone', minibar_check_asked: 'Mini-bar check asked', payment_taken: 'Payment taken', advance_taken: 'Advance taken', refund_paid: 'Money returned', left_holding: 'Checked out with money to return', money_kept: 'Money kept by the hotel', charge_added: 'Extra added', discount_given: 'Discount given', entry_voided: 'Bill line voided', payment_voided: 'Payment voided', statement_sent: 'Statement sent', night_added: 'Booked night added to this stay', night_add_undone: 'Added night undone', night_move_asked: 'Manager asked to add a night', joined_into: 'Joined into another stay' }
const WITH_AMOUNT = ['left_owing', 'left_holding', 'money_kept', 'payment_taken', 'advance_taken', 'refund_paid', 'charge_added', 'discount_given', 'entry_voided']
const WITH_REASON = ['left_owing', 'left_holding', 'money_kept', 'cancelled', 'no_show']
const ICON = { long_stay_started: 'dates', long_stay_approved: 'ok', leaving_date_set: 'dates', created: 'dates', moved: 'move', dates_changed: 'dates', cancelled: 'cancel', no_show: 'noshow', checked_in: 'checkin', checked_out: 'checkout', left_owing: 'checkout', left_holding: 'checkout', check_out_undone: 'checkin', minibar_check_asked: 'remind', payment_taken: 'pay', advance_taken: 'pay', refund_paid: 'refund', money_kept: 'pay', charge_added: 'add', discount_given: 'discount', entry_voided: 'void', payment_voided: 'void', statement_sent: 'send', night_added: 'dates', night_add_undone: 'dates', night_move_asked: 'remind', joined_into: 'dates' }
const TONE = { created: 'info', checked_in: 'info', checked_out: 'info', payment_taken: 'money', advance_taken: 'money', left_owing: 'bad', left_holding: 'warn', money_kept: 'warn', cancelled: 'bad', no_show: 'bad', entry_voided: 'bad', payment_voided: 'bad' }

const day = (d) => d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short' }).replace(',', '')
const time = (d) => d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
const short = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })

/** events from the server, oldest first. money: kobo -> text. Returns [{ day, items }], newest first. */
export function timeline(events, money) {
  const groups = []
  for (const e of [...(events || [])].reverse()) {
    const at = new Date(e.created_at)
    const d = e.detail || {}
    const meta = [time(at), e.by_name,
      WITH_AMOUNT.includes(e.kind) && d.amount_kobo ? money(d.amount_kobo) : '',
      WITH_REASON.includes(e.kind) ? d.reason : ''].filter(Boolean).join(' · ')
    let change = null
    if (e.kind === 'moved' && e.from_room && e.to_room) change = [e.from_room, e.to_room]
    if (e.kind === 'dates_changed' && d.from?.length === 2 && d.to?.length === 2) change = [`${short(d.from[0])} to ${short(d.from[1])}`, `${short(d.to[0])} to ${short(d.to[1])}`]
    const item = { id: e.id, title: TITLE[e.kind] || e.kind.replace(/_/g, ' '), meta, change, icon: ICON[e.kind] || 'ok', tone: TONE[e.kind] || 'plain' }
    const label = day(at)
    if (groups.at(-1)?.day !== label) groups.push({ day: label, items: [] })
    groups.at(-1).items.push(item)
  }
  return groups
}

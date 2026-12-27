// STAFF-TIPS-1: when to warn staff before they save. Fixed rules; nothing is blocked.

/** An extra charge worded like a deposit. */
export const looksLikeDeposit = (kind, description) => kind === 'extra' && /deposit|caution/i.test(String(description || ''))

/** The date the guest is booked until, when checking out today would be early. Otherwise null. */
export function bookedPast(r, today) {
  if (!r || r.status !== 'checked_in' || r.open_ended || r.kind === 'hours') return null
  const until = String(r.check_out || '').slice(0, 10)
  return until > today ? until : null
}

export const dayText = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short' })

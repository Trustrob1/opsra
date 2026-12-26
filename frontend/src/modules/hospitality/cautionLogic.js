// CAUTION-1: what a booking should pay as a caution deposit, and what goes back at check-out. The server decides; this only shows it.
export function dueFor(rules, typeId, hours = false) {
  if (!rules?.enabled) return 0
  const src = rules.mode === 'by_type' ? rules.by_type?.[typeId] : rules
  return Number(src?.[hours ? 'hours_kobo' : 'night_kobo'] || 0)
}

export function split(leftKobo, balanceKobo, useForBill) {
  const toBill = useForBill ? Math.min(leftKobo, Math.max(0, balanceKobo)) : 0
  return { toBill, back: leftKobo - toBill }
}

export function wayIssue(way, accts) {
  if (!way.method) return 'Choose how the deposit is paid.'
  const kind = way.method === 'pos' ? 'pos' : way.method === 'bank_transfer' ? 'bank' : null
  if (kind && accts.filter((a) => a.kind === kind).length > 1 && !way.account) return kind === 'pos' ? 'Choose the POS terminal for the deposit.' : 'Choose the bank account for the deposit.'
  return ''
}

export function wayBody(way, accts) {
  const kind = way.method === 'pos' ? 'pos' : way.method === 'bank_transfer' ? 'bank' : null
  const only = kind ? accts.filter((a) => a.kind === kind) : []
  return { method: way.method, payment_account_id: (only.length === 1 ? only[0].id : way.account) || null, reference: (way.reference || '').trim() || null }
}

export const EMPTY_WAY = { method: '', account: '', reference: '' }
export const readyToLeave = (dep) => !dep || dep.status !== 'held' || dep.check_status === 'clean' || dep.check_status === 'approved'

/** CAUTION-3: the deposit card shows only when someone has to act: take it, record the room check or approve damage. */
export function panelNeeded(dep) {
  const d = dep?.deposit
  if (!d) return !!dep?.needed
  return d.status === 'held' && (d.check_status === 'asked' || d.check_status === 'damage')
}

/** CAUTION-2: where the deposit is, for the box at the top of the booking and the note under the statement. null = no deposit here. */
export function depositBox(dep, money) {
  const d = dep?.deposit
  if (!d) return dep?.needed ? { kobo: dep.due_kobo, note: 'Not paid yet', tone: 'wait' } : null
  if (d.status === 'to_return') return { kobo: d.left_kobo, note: 'Waiting to be sent back', tone: 'wait' }
  if (d.status === 'held') {
    const note = d.check_status === 'asked' ? 'Held · waiting for room check' : d.check_status === 'damage' ? 'Held · damage to approve' : 'Held'
    return { kobo: d.left_kobo, note, tone: 'held' }
  }
  const bits = [d.returned_kobo > 0 ? `${money(d.returned_kobo)} returned` : '', d.damage_used_kobo > 0 ? `${money(d.damage_used_kobo)} damage` : '', d.bill_kobo > 0 ? `${money(d.bill_kobo)} to the bill` : '']
  return { kobo: 0, note: bits.filter(Boolean).join(' · ') || 'Finished', tone: 'done' }
}

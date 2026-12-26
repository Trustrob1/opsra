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

/**
 * frontend/src/modules/hospitality/topupsLogic.js
 * TOPUP-PANEL-1 - plain words and numbers for the Top-ups tab (no screen code here, so it can be tested).
 */
export const TABS = [['waiting', 'Waiting'], ['received', 'Received'], ['not_received', 'Not received'], ['returned', 'Returned']]
export const REJECT_PRESETS = ['No credit seen in the account', 'Amount is less than required', 'Paid into a different account']

const naira = (kobo) => `₦${(Number(kobo || 0) / 100).toLocaleString('en-NG', { maximumFractionDigits: 2 })}`
export const money = naira

/** The pill and the line under it, in the words the desk uses. */
export function standing(r) {
  if (r.stage === 'waiting') {
    return r.claimed
      ? { pill: 'Guest says paid', tone: 'warn', sub: r.has_proof ? `Receipt attached · ${r.reference}` : `No receipt photo · ${r.reference}` }
      : { pill: 'Waiting for the money', tone: 'warn', sub: 'Guest has not tapped “I have paid”' }
  }
  if (r.stage === 'received') {
    const who = r.confirmed_by ? `Confirmed by ${r.confirmed_by}` : r.method === 'card' ? 'Paid by card' : ''
    return { pill: 'Added to the bill', tone: 'good', sub: [who, r.receipt].filter(Boolean).join(' · ') }
  }
  if (r.stage === 'not_received') {
    return { pill: 'Not received', tone: 'bad', sub: r.reason ? `“${r.reason}”` : 'Never confirmed by the desk' }
  }
  if (r.to_return_kobo > 0) return { pill: 'To return', tone: 'warn', sub: `${naira(r.to_return_kobo)} to give back to the guest` }
  return { pill: 'Returned', tone: 'good', sub: r.refunded_kobo ? `${naira(r.refunded_kobo)} given back` : '' }
}

/** The four cards at the top. */
export function cards(s) {
  const x = s || {}
  return [
    { key: 'waiting', label: 'Waiting for you', value: naira(x.waiting_kobo), sub: x.waiting_count ? `${x.waiting_count} transfer${x.waiting_count === 1 ? '' : 's'}${x.claimed_count ? ` · ${x.claimed_count} say paid` : ''}` : 'Nothing waiting', tone: x.waiting_count ? 'warn' : '' },
    { key: 'today', label: 'Received today', value: naira(x.today_kobo), sub: `Card ${naira(x.today_card_kobo)} · Transfer ${naira(x.today_transfer_kobo)}`, tone: '' },
    { key: 'week', label: 'Received this week', value: naira(x.week_kobo), sub: 'Last 7 days', tone: '' },
    { key: 'held', label: 'Held for guests now', value: naira(x.held_kobo), sub: 'Unspent, guests in the hotel', tone: '' },
  ]
}

const cell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`
/** The list as a spreadsheet file the desk can open (comma separated). */
export function toCsv(rows) {
  const head = ['When', 'Guest', 'Phone', 'Room', 'Paid by', 'Amount (naira)', 'Where it stands', 'Reference', 'Receipt']
  const lines = (rows || []).map((r) => [r.when, r.guest_name, r.guest_phone, r.unit_number, r.how, Number(r.amount_kobo || 0) / 100, standing(r).pill, r.reference, r.receipt].map(cell).join(','))
  return [head.map(cell).join(','), ...lines].join('\r\n')
}

export const emptyText = (tab) => ({
  waiting: 'No top-up transfers are waiting. They show here when a guest adds spending money by bank transfer.',
  received: 'No top-ups received in this period yet.',
  not_received: 'No top-ups were marked not received in this period.',
  returned: 'Nothing is being returned. Top-ups come back here when a stay is cancelled.',
}[tab] || 'Nothing here yet.')

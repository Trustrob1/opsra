/**
 * frontend/src/modules/hospitality/requestsLogic.js
 * ROOM-REQ-1 - the rules the screens share for room-page service requests: how a guest may pay, how the desk closes a request,
 * and how the lists are grouped. These mirror what the server enforces (the server has the last word). Money is kobo.
 */
export const HOW = { room_bill: 'Add to room bill', cash: 'Cash', card: 'Card', bank_transfer: 'Bank transfer', pos: 'POS' }
export const WHEN = { before: 'Before the service', after: 'After the service', deposit: 'A deposit now, the rest later' }
export const KIND_NAME = { laundry: 'Laundry', car_wash: 'Car wash', airport_pickup: 'Airport pickup', shuttle: 'Hotel shuttle', taxi: 'Taxi', other: 'Other' }
export const JOB_NAME = { front_desk: 'Front desk', housekeeping: 'Housekeeping', guest_services: 'Guest services' }
export const TRANSPORT = ['airport_pickup', 'shuttle', 'taxi']

/** What the guest can choose for one service: the "when" options, and the "how" options for each. `ways` is what the hotel can take online. */
export function payChoices(service, total, ways = {}) {
  const timings = service?.pay_timings?.length ? service.pay_timings : ['after']
  const methods = service?.pay_methods?.length ? service.pay_methods : ['room_bill']
  const online = (m) => (m === 'card' ? !!ways.card : m === 'bank_transfer' ? !!ways.bank_transfer : true)
  const howFor = (when) => {
    if (!(total > 0) && when !== 'after') return []
    if (when === 'after') return methods.filter((m) => m !== 'card')
    if (when === 'before') return methods.filter((m) => m !== 'room_bill' && online(m))
    return methods.filter((m) => (m === 'card' || m === 'bank_transfer') && online(m))
  }
  const whens = ['before', 'after', 'deposit'].filter((w) => timings.includes(w) && howFor(w).length > 0)
  return { whens, howFor }
}

/** The smallest deposit, in kobo (rounded up), and whether a deposit amount is allowed. */
export const depositLeast = (total, pct) => Math.ceil((total * (Number(pct) || 50)) / 100)
export const depositProblem = (kobo, total, pct) => {
  if (!(kobo > 0)) return 'Enter the deposit you want to pay now.'
  if (kobo < depositLeast(total, pct)) return `The deposit must be at least ₦${(depositLeast(total, pct) / 100).toLocaleString('en-NG')}.`
  if (kobo >= total) return 'A deposit is less than the full price. Choose "Before the service" to pay it all.'
  return ''
}

/** The first valid choice for a service, so the form never opens on something the hotel does not offer. */
export function firstChoice(service, total, ways) {
  const { whens, howFor } = payChoices(service, total, ways)
  const when = whens.includes('after') ? 'after' : whens[0] || 'after'
  return { when, how: howFor(when)[0] || 'room_bill' }
}

/** One line for the guest's button and summary. */
export function payNote(choice, total, deposit) {
  const m = (k) => `₦${(k / 100).toLocaleString('en-NG')}`
  if (!(total > 0)) return 'The team will tell you the price. You can pay when it is done.'
  if (choice.when === 'after') return choice.how === 'room_bill' ? 'Added to your room bill when it is done.' : `You pay ${HOW[choice.how].toLowerCase()} when it is done.`
  if (choice.when === 'before') return `You pay ${m(total)} by ${HOW[choice.how].toLowerCase()} now.`
  return `You pay ${m(deposit || 0)} by ${HOW[choice.how].toLowerCase()} now and ${m(Math.max(0, total - (deposit || 0)))} later.`
}

const TONES = { bill: ['#EAF1FB', '#1B4F9C'], paid: ['#E7F6EC', '#0B6B3A'], ask: ['#F1F3F6', '#4B5563'], late: ['#FFF1D6', '#8A5A00'] }
export const toneStyle = (tone) => { const [bg, fg] = TONES[tone] || TONES.ask; return { background: bg, color: fg } }

/** How the desk can close a request: which "how was it paid" choices to show, what is already paid, and what is left to take. */
export function doneBox(r) {
  const paidOnline = r.pay && r.pay.state === 'paid' ? r.pay.amount_kobo : 0
  const left = Math.max(0, (r.total_kobo || 0) - paidOnline)
  const blocked = !!(r.pay && ['waiting', 'claimed'].includes(r.pay.state))
  const methods = r.pay_to === 'provider' ? [] : ['room_bill', 'cash', 'pos', 'bank_transfer']
  const guestWay = ['cash', 'pos', 'bank_transfer'].includes(r.pay_method) ? r.pay_method : 'room_bill'
  return { paidOnline, left, blocked, methods, pick: left > 0 ? guestWay : 'room_bill', needsPrice: !!r.on_request }
}

/** Group open requests for the board: New, Accepted. */
export const column = (rows, status) => rows.filter((r) => r.status === status)

/** The top few for the Today panel; the rest are one tap away on the Requests tab. */
export function peek(rows, n = 3) {
  const order = [...rows].sort((a, b) => (a.status === b.status ? String(a.created_at).localeCompare(String(b.created_at)) : a.status === 'waiting' ? -1 : 1))
  return { shown: order.slice(0, n), more: Math.max(0, order.length - n) }
}

/** A request as a CSV row for the All requests export. */
const csvCell = (v) => { const t = String(v ?? '').replace(/\r?\n/g, ' '); return /[",]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t }
export function toCsv(rows) {
  const head = ['Created', 'Room', 'Guest', 'Request', 'Status', 'Handled by', 'Amount (₦)', 'Payment']
  const body = rows.map((r) => [r.created_at, r.room, r.guest_name, r.title, r.status, JOB_NAME[r.handled_job] || r.handled_job, (r.total_kobo || 0) / 100, r.pay_label])
  return [head, ...body].map((l) => l.map(csvCell).join(',')).join('\n')
}

/** Short "5 min ago" text. */
export function ago(iso, now = Date.now()) {
  if (!iso) return ''
  const m = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60000))
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.floor(m / 60)} h ago` : `${Math.floor(m / 1440)} d ago`
}

/** Which tabs a person sees on Reservations: guest-services staff see only the request tabs. */
export const requestTabsOnly = (perms) => !!perms.guest_services && !perms.front_desk && !perms.manager

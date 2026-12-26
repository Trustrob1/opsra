/** MY-DAY-1 — words and the printed slip for a staff member's own day. Money is kobo. */
export const METHOD_NAME = { bank_transfer: 'Transfer', cash: 'Cash', pos: 'POS', ussd: 'USSD', paystack: 'Paystack', other: 'Other' }
export const methodNames = (list) => (list || []).map((m) => METHOD_NAME[m] || m).join(', ')
export const nairaK = (k) => `₦${(Number(k || 0) / 100).toLocaleString('en-NG', { maximumFractionDigits: 2 })}`
export const timeOf = (iso) => (iso ? new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Lagos' }) : '')
export const dayName = (day) => new Date(`${day}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })

export const orderPlace = (o) => (o.room ? `Room ${o.room}` : o.table ? `Table ${o.table}` : o.guest || 'Walk-in')
export const itemCount = (o) => (o.lines || []).reduce((n, l) => n + Number(l.quantity || 0), 0)
export const roomName = (r) => [r.room ? `Room ${r.room}` : null, r.guest].filter(Boolean).join(' · ')
export function roomDetail(r) {
  const stay = r.kind === 'long' ? 'Long stay' : r.kind === 'hours' ? 'Short stay' : `${r.nights} night${r.nights === 1 ? '' : 's'}`
  return [stay, methodNames(r.methods)].filter(Boolean).join(' · ')
}
/** The lines under an open order: how it was paid, discount, why it was cancelled. */
export function orderNotes(o) {
  const out = []
  if (o.discount_kobo) out.push(`Discount ${nairaK(o.discount_kobo)}${o.discount_reason ? `: ${o.discount_reason}` : ''}${o.discount_by ? ` (approved by ${o.discount_by})` : ''}`)
  if (o.lines?.some((l) => l.comp)) out.push('Complimentary items are shown at ₦0')
  if (o.tag === 'Cancelled') out.push(`Cancelled${o.void_reason ? `: ${o.void_reason}` : ''}`)
  else if (o.tag === 'On room bill') out.push('Added to the room bill · not in your money')
  else if (o.methods?.length) out.push(`Paid by ${methodNames(o.methods)} · received by ${(o.received_by || []).join(', ')}`)
  else if (o.tag === 'Not paid') out.push('Not paid yet')
  return out
}

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const n = (k) => nairaK(k).slice(1)

/** The 80 mm (or 58 mm) slip: money first, then every room, order and item. */
export function myDaySlip(d, business, width = 80, now = new Date()) {
  const row = (a, b = '', cls = '') => `<div class="r ${cls}"><span>${esc(a)}</span><span>${esc(b)}</span></div>`
  const out = [`<div class="c"><b>${esc(business)}</b></div>`, row(`My day · ${dayName(d.day)}`), row(`${d.name} · printed ${timeOf(now.toISOString())}`), '<hr>']
  d.by_method.forEach((m) => out.push(row(METHOD_NAME[m.method] || m.method, n(m.kobo))))
  out.push(row('COLLECTED (NGN)', n(d.collected_kobo), 'b'))
  if (d.given_back_kobo) out.push(row('Given back to guests', n(d.given_back_kobo)))
  ;(d.caution_in || []).forEach((m) => out.push(row(`Deposits held (${METHOD_NAME[m.method] || m.method})`, n(m.kobo))))
  if (d.caution_back_kobo) out.push(row('Deposits returned', n(d.caution_back_kobo)))
  if (d.on_room_bill_kobo) out.push(row('On room bills', n(d.on_room_bill_kobo)))
  if (d.rooms.length) {
    out.push('<hr>', row('ROOMS', n(d.rooms_total_kobo), 'b'))
    d.rooms.forEach((r) => out.push(row(`${roomName(r)}, ${roomDetail(r)}, ${r.tag}`, n(r.total_kobo))))
  }
  const orders = (title, list, total) => {
    out.push('<hr>', row(title, n(total), 'b'))
    list.forEach((o) => {
      out.push(row(`#${o.number} ${orderPlace(o)}, ${o.tag === 'Paid' ? methodNames(o.methods) || 'Paid' : o.tag}`, n(o.total_kobo)))
      o.lines.forEach((l) => out.push(row(`${l.quantity} ${l.name}${l.comp ? ' (free)' : ''}`, n(l.total_kobo), 'i')))
      if (o.discount_kobo) out.push(row('Discount', `-${n(o.discount_kobo)}`, 'i'))
      if (o.charges_kobo) out.push(row('Charges', n(o.charges_kobo), 'i'))
    })
  }
  if (d.orders.length) orders('ORDERS', d.orders, d.orders_total_kobo)
  if (d.games.length || d.services.length) {
    orders('SERVICES, GAMES', d.games, d.services_total_kobo)
    d.services.forEach((s) => out.push(row(`${s.title}${s.room ? ` R${s.room}` : ''}, ${s.tag}`, n(s.total_kobo))))
  }
  if (d.other.length) {
    out.push('<hr>', row('OTHER MONEY RECEIVED', '', 'b'))
    d.other.forEach((o) => out.push(row(`${o.label}, ${METHOD_NAME[o.method] || o.method}`, n(o.kobo))))
  }
  out.push('<hr><br>Handed to: ______________')
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>@page { size: ${width}mm auto; margin: 0; } * { box-sizing: border-box; }
body { margin: 0; width: ${width}mm; padding: 3mm 3mm 8mm; font-family: Arial, sans-serif; font-size: ${width === 58 ? 11 : 12}px; color: #000; }
hr { border: 0; border-top: 1px dashed #000; } .r { display: flex; justify-content: space-between; gap: 6px; } .r span:last-child { white-space: nowrap; }
.b { font-weight: 700; } .i { padding-left: 10px; } .c { text-align: center; }</style></head><body>${out.join('')}</body></html>`
}

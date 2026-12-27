// PRINT-STOCK-1: the 80 mm / 58 mm stock slips (request list, delivery, received). Text only, no screens, so it can be tested.
import { byRequest, natural } from './storeLogic.js'

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const BLANK = '____'
const stamp = (v) => new Date(v || Date.now()).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })

/** sections: [{ head, rows: [[item, first, second]] }] */
export function slipHtml({ paper = 80, hotel = '', title, info = [], cols, sections, notes = [], sign = [] }) {
  const body = sections.map((s) => `${s.head ? `<div class="s">${esc(s.head)}</div>` : ''}<table>${s.rows.map(([i, a, b]) => `<tr><td>${esc(i)}</td><td class="n">${esc(a)}</td><td class="n">${esc(b)}</td></tr>`).join('')}</table>`).join('')
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>@page{size:${paper}mm auto;margin:0}*{box-sizing:border-box}
body{margin:0;width:${paper}mm;padding:3mm 3mm 8mm;font-family:Arial,sans-serif;font-size:${paper === 58 ? 11 : 12}px;color:#000}
h1{font-size:15px;margin:0;text-align:center}.t{text-align:center;font-weight:700;margin-top:2px}hr{border:0;border-top:1px dashed #000;margin:6px 0}
table{width:100%;border-collapse:collapse}td,th{padding:2px 0;vertical-align:top;text-align:left}.n{text-align:right;width:${paper === 58 ? 11 : 15}mm;padding-left:4px}
.s{font-weight:700;margin-top:6px}.g{margin-top:22px}</style></head><body>
<h1>${esc(hotel)}</h1><div class="t">${esc(title)}</div><hr>${info.filter(Boolean).map((l) => `<div>${esc(l)}</div>`).join('')}<hr>
<table><tr><th>ITEM</th><th class="n">${esc(cols[0])}</th><th class="n">${esc(cols[1])}</th></tr></table>${body}<hr>
${notes.map((l) => `<div>${esc(l)}</div>`).join('')}${sign.map((s) => `<div class="g">${esc(s)}: ________________</div>`).join('')}</body></html>`
}

/** What has been asked for: one request, or everything waiting. `given` is left blank to fill in by hand. */
export function requestSlip({ paper, hotel, lines, placeName }) {
  const groups = byRequest(lines.filter((l) => l.status !== 'cancelled'))        // STORE-EDIT-1
  const who = (g) => `${placeName(g.place)} · ${g.asked_by || 'Someone'} · ${stamp(g.asked_at)}`
  const one = groups.length === 1
  return slipHtml({
    paper, hotel, title: one ? 'STOCK REQUEST' : 'STOCK REQUESTS TO PICK', cols: ['ASKED', 'GIVEN'],
    info: one ? [`Date: ${stamp(groups[0].asked_at)}`, `For: ${placeName(groups[0].place)}`, `Asked by: ${groups[0].asked_by || '-'}`, groups[0].note && `Note: ${groups[0].note}`] : [`Printed: ${stamp()}`],
    sections: groups.map((g) => ({ head: one ? '' : who(g), rows: g.lines.map((l) => [l.label, l.asked_label, l.status === 'waiting' ? BLANK : l.given_label]) })),
    sign: ['Given by'],
  })
}

/** Sent by the store and not yet counted: `got` is left blank. */
export function sentSlip({ paper, hotel, delivery }) {
  return slipHtml({
    paper, hotel, title: 'STOCK SENT', cols: ['SENT', 'GOT'],
    info: [`Sent: ${stamp(delivery.sent_at)}`, delivery.asked_by && `Asked by: ${delivery.asked_by}`, delivery.sent_by && `Sent by: ${delivery.sent_by}`],
    sections: [{ rows: delivery.lines.map((l) => [l.label, l.sent_label, BLANK]) }],
    sign: ['Sent by', 'Received by'],
  })
}

/** Just counted. rows come from countRows; got is what was typed for each line. */
export function receivedSlip({ paper, hotel, delivery, rows, got, why }) {
  const shown = (r) => `${got[r.line_id]} ${r.shownUnit}`
  const short = rows.filter((r) => r.short)
  return slipHtml({
    paper, hotel, title: 'STOCK RECEIVED', cols: ['SENT', 'GOT'],
    info: [`Received: ${stamp()}`, delivery.asked_by && `Asked by: ${delivery.asked_by}`, delivery.sent_by && `Sent by: ${delivery.sent_by}`],
    sections: [{ rows: rows.map((r) => [r.label, r.sent_label, shown(r)]) }],
    notes: short.length ? [`Short: ${short.map((r) => `${r.label} ${natural(r.sent, r.unit)[0] - Number(got[r.line_id])} ${r.shownUnit}`).join(', ')}`, `Reason: ${why.trim()}`] : [],
    sign: ['Sent by', 'Received by'],
  })
}

/** Movement rows of one request belong together. Stock moved without a request: same places and sender, within two minutes. */
export function byMove(items) {
  const order = []
  const map = {}
  const loose = {}                                              // the latest unrequested move for each from|to|sender
  items.forEach((r) => {
    const route = `${r.from}|${r.to}`
    let key = r.group ? `${r.group}|${route}` : ''
    if (!key) {
      const who = `${route}|${r.sent_by || ''}`
      const last = loose[who]
      const near = last && Math.abs(new Date(last.at) - new Date(r.at)) <= 120000     // rows arrive in time order
      key = near ? last.key : `${who}|${r.id}`
      loose[who] = { key, at: r.at }
    }
    if (!map[key]) { map[key] = { key, from: r.from, to: r.to, at: r.at, rows: [] }; order.push(key) }
    map[key].rows.push(r)
  })
  return order.map((k) => {
    const g = map[k]
    const all = (f) => [...new Set(g.rows.map((r) => r[f]).filter(Boolean))].join(', ')
    return { ...g, asked_by: all('asked_by'), sent_by: all('sent_by'), counted_by: all('counted_by') }
  })
}

/** A reprint from the history. */
export function moveSlip({ paper, hotel, move }) {
  const why = move.rows.filter((r) => r.reason).map((r) => `${r.item}: ${r.reason}`)
  return slipHtml({
    paper, hotel, title: 'STOCK MOVEMENT (COPY)', cols: ['SENT', 'GOT'],
    info: [`Sent: ${stamp(move.at)}`, `From: ${move.from}`, `To: ${move.to}`, move.asked_by && `Asked by: ${move.asked_by}`, move.sent_by && `Sent by: ${move.sent_by}`, move.counted_by && `Counted by: ${move.counted_by}`],
    sections: [{ rows: move.rows.map((r) => [r.item, r.sent_label, r.received_label || BLANK]) }],
    notes: why, sign: ['Sent by', 'Received by'],
  })
}

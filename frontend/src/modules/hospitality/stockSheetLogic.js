// STOCK-SHEET-1: the daily stock sheet - which columns show, how figures read, and the printed page.
export const MOVE_COLS = [
  ['received', 'Received'], ['moved_out', 'Moved out'], ['sold', 'Sold'], ['free', 'Free'],
  ['used', 'Used'], ['damaged', 'Damaged/Lost'], ['adjusted', 'Adjusted'],
]

export const COLUMN_WORD = {
  received: 'Received', moved_out: 'Moved out', sold: 'Sold', free: 'Given free',
  used: 'Used', damaged: 'Damaged or lost', adjusted: 'Adjusted',
}

// "Used" is only worth a column when something was used that day (kitchen and housekeeping places).
export const columnsFor = (rows) => MOVE_COLS.filter(([k]) => k !== 'used' || (rows || []).some((r) => r.used))

export function qty(n, unit) {
  const v = Math.abs(Number(n) || 0)
  if (unit === 'g') return v >= 1000 ? `${+(v / 1000).toFixed(3)} kg` : `${v} g`
  if (unit === 'ml') return v >= 1000 ? `${+(v / 1000).toFixed(3)} L` : `${v} ml`
  return v.toLocaleString('en-NG')
}

export const signed = (n, unit) => (n > 0 ? `+${qty(n, unit)}` : n < 0 ? `−${qty(n, unit)}` : '0')

export const level = (n, unit) => (n < 0 ? `−${qty(n, unit)}` : qty(n, unit))

export const money = (v) => (v === null || v === undefined ? '—' : `₦${Number(v).toLocaleString('en-NG')}`)

export function shown(rows, { only, q }) {
  const want = String(q || '').trim().toLowerCase()
  return (rows || []).filter((r) => (only !== 'moved' || r.moved) && (!want || String(r.label || '').toLowerCase().includes(want)))
}

export const dayLabel = (ymd, today) => {
  const t = new Date(`${ymd}T12:00:00`)
  const s = t.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
  return ymd === today ? `Today, ${s}` : s
}

/** HISTORY-FIND-2: the words for a sheet that may cover several days. data has from, date (the last day) and today. */
export function rangeWords(data) {
  const several = !!data.from && data.from !== data.date
  const short = (d) => new Date(`${d}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
  return {
    several,
    title: several ? `${short(data.from)} to ${short(data.date)}` : dayLabel(data.date, data.today),
    start: several ? `Start of ${short(data.from)}` : 'Opening',
    end: several ? `End of ${short(data.date)}` : data.date === data.today ? 'Current' : 'End of day',
    moved: several ? 'Moved in these dates' : 'Moved on this day',
    none: several ? 'No movement in these dates.' : 'No movement on this day.',
  }
}

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

export function printPage(data, rows) {
  const cols = columnsFor(rows)
  const cell = (t, left) => `<td style="text-align:${left ? 'left' : 'right'}">${esc(t)}</td>`
  const body = rows.map((r) => `<tr>${cell(r.label, true)}${cell(level(r.opening, r.unit))}${cols.map(([k]) => cell(signed(r[k], r.unit))).join('')}${cell(level(r.current, r.unit))}${cell(money(r.sold_value))}<td></td></tr>`).join('')
  const words = rangeWords(data)
  return `<!doctype html><html><head><meta charset="utf-8"><title>Stock sheet</title><style>
@page{size:A4 landscape;margin:10mm}body{font:11px sans-serif;color:#000}h1{font-size:15px;margin:0 0 6px}
table{width:100%;border-collapse:collapse}th,td{border:1px solid #999;padding:3px 5px;text-align:right}th:first-child{text-align:left}
</style></head><body><h1>Stock sheet · ${esc(data.place_name)} · ${esc(words.title)}</h1>
<table><thead><tr><th>Item</th><th>${esc(words.start)}</th>${cols.map(([, l]) => `<th>${l}</th>`).join('')}<th>${words.several ? esc(words.end) : 'End'}</th><th>Sold value</th><th style="width:60px">Counted</th></tr></thead><tbody>${body}</tbody></table>
<p>Total sold value: <b>${money(data.sold_value)}</b></p><p>Counted by: ______________________ &nbsp; Checked by: ______________________</p></body></html>`
}

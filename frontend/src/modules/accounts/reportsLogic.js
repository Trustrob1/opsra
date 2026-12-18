/** REPORTS-4a — small pure helpers for Accounts › Reports (tested in reportsLogic.test.mjs). */
import { addDays, money } from './accountsMoney.js'

export const KINDS = [['end-of-day', 'End of day'], ['sales', 'Sales'], ['money', 'Money'], ['spending', 'Spending'], ['customers', 'Customers'], ['guest-balances', 'Guest balances']]
export const ROWS_PER_PAGE = 10
export const DETAIL_PER_PAGE = 8

// A cell from the server: plain text, {k: kobo} for money, or {pct: n} for a change.
export const cellText = (c) => {
  if (c && typeof c === 'object') {
    if ('k' in c) return money(c.k / 100)
    if ('pct' in c) return `${c.pct > 0 ? '▲ ' : c.pct < 0 ? '▼ ' : ''}${Math.abs(c.pct)}%`
  }
  return c === null || c === undefined ? '' : String(c)
}
export const cellColor = (c) => (c && typeof c === 'object' && 'pct' in c ? (c.pct > 0 ? '#136C33' : c.pct < 0 ? '#C0392B' : undefined) : undefined)

const monday = (ymd) => addDays(ymd, -((new Date(`${ymd}T00:00:00Z`).getUTCDay() + 6) % 7))
const first = (ymd) => `${ymd.slice(0, 8)}01`

export const PRESETS = [['today', 'Today'], ['week', 'This week'], ['7', 'Last 7 days'], ['month', 'This month'], ['last', 'Last month']]
export const presetRange = (key, today) => {
  if (key === 'week') return [monday(today), today]
  if (key === '7') return [addDays(today, -6), today]
  if (key === 'month') return [first(today), today]
  if (key === 'last') { const end = addDays(first(today), -1); return [first(end), end] }
  return [today, today]
}

export const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000) + 1

// ‹ and › move by the length of the period shown, never past today.
export const stepRange = (from, to, dir, today) => {
  const n = daysBetween(from, to)
  const a = addDays(from, dir * n)
  const b = addDays(to, dir * n)
  return b > today ? [addDays(today, 1 - n), today] : [a, b]
}

export const rangeLabel = (from, to) => {
  if (!from) return 'Choose dates'
  const f = (ymd, o) => new Date(`${ymd}T00:00:00`).toLocaleDateString('en-GB', o)
  if (from === to) return f(from, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
  if (from.slice(0, 7) === to.slice(0, 7)) return `${Number(from.slice(8))} – ${f(to, { day: 'numeric', month: 'short', year: 'numeric' })}`
  return `${f(from, { day: 'numeric', month: 'short' })} – ${f(to, { day: 'numeric', month: 'short', year: 'numeric' })}`
}

// The person who took or recorded each line, when the table has such a column.
export const staffColumn = (head) => head.findIndex((h) => h === 'Taken by' || h === 'By' || h === 'Recorded by')

export const filterRows = (rows, text, column = -1, who = '') => {
  const needle = String(text || '').trim().toLowerCase()
  return rows.filter((r) => (!who || cellText(r[column]) === who) && (!needle || r.some((c) => cellText(c).toLowerCase().includes(needle))))
}

export const pageOf = (list, page, size) => {
  const pages = Math.max(1, Math.ceil(list.length / size))
  const p = Math.min(Math.max(0, page), pages - 1)
  const start = p * size
  return { page: p, pages, items: list.slice(start, start + size), text: list.length ? `${start + 1}–${Math.min(start + size, list.length)} of ${list.length}` : '0' }
}

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

// The page that is printed: the totals, then every section with its lines.
export const printPage = (sheet) => {
  const cards = (sheet.cards || []).map((c) => `<td><div class="m">${esc(c.label)}</div><div class="v">${esc(cellText(c.value))}</div><div class="m">${esc(c.sub)}</div></td>`).join('')
  const sections = (sheet.sections || []).map((s) => {
    const rows = s.rows.length
      ? `<tr class="c"><td></td><td class="r">${esc(s.cols?.[0])}</td><td class="r">${esc(s.cols?.[1])}</td></tr>${s.rows.map((r) => `<tr><td>${esc(r.label)}${r.note ? ` <span class="m">${esc(r.note)}</span>` : ''}</td><td class="r">${esc(cellText(r.mid))}</td><td class="r"><b>${esc(cellText(r.value))}</b></td></tr>`).join('')}`
      : `<tr><td colspan="3" class="m">${esc(s.empty)}</td></tr>`
    return `<table class="s"><tr class="h"><td>${esc(s.title)}</td><td class="r">${esc(cellText(s.total_mid))}</td><td class="r">${esc(cellText(s.total))}</td></tr>${rows}</table>`
  }).join('')
  const css = 'body{font-family:Arial,Helvetica,sans-serif;font-size:12px;color:#000;margin:0}h1{font-size:18px;margin:2px 0 10px}.m{color:#555;font-size:10.5px}.v{font-size:16px;font-weight:700}'
    + 'table{width:100%;border-collapse:collapse}.k td{border:1px solid #bbb;padding:8px;width:25%;vertical-align:top}.s{margin-top:14px}.s td{padding:4px 6px;border-bottom:1px solid #ddd}.r{text-align:right;white-space:nowrap}'
    + '.h td{background:#eee;font-weight:700;font-size:13px}.c td{font-size:10px;color:#555}tr{page-break-inside:avoid}@page{size:A4;margin:14mm}*{-webkit-print-color-adjust:exact;print-color-adjust:exact}'
  const sub = [sheet.business, sheet.small].filter(Boolean).join(' · ')
  return `<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body><div class="m">${esc(sub)}</div><h1>${esc(sheet.title)}</h1><table class="k"><tr>${cards}</tr></table>${sections}${sheet.note ? `<p class="m">${esc(sheet.note)}</p>` : ''}</body></html>`
}

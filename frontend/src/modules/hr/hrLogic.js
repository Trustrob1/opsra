/** HR-1 — small pure helpers for the HR screens. */
export const TYPES = [['full_time', 'Full time'], ['part_time', 'Part time'], ['casual', 'Casual'], ['contract', 'Contract']]
export const REASONS = [['resigned', 'Resigned'], ['dismissed', 'Dismissed'], ['contract_ended', 'Contract ended'], ['other', 'Other']]

export const day = (v) => {
  if (!v) return ''
  const dt = new Date(`${String(v).slice(0, 10)}T00:00:00`)
  return Number.isNaN(dt.getTime()) ? '' : dt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}

/** '19:00' -> '7pm', '07:30' -> '7:30am' */
export const clock = (v) => {
  if (!/^\d\d:\d\d$/.test(v || '')) return ''
  const [h, m] = v.split(':').map(Number)
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''}${h < 12 ? 'am' : 'pm'}`
}

export const shiftHours = (s) => {
  const first = `${clock(s.start)} – ${clock(s.end)}`
  return s.start2 ? `${first}, ${clock(s.start2)} – ${clock(s.end2)}` : first
}

export const endsNextDay = (s) => !s.start2 && !!s.start && !!s.end && s.end < s.start

export const initials = (name) => String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?'

/** What the list says about someone: [words, tone] */
export const standing = (p) => {
  if (p.status === 'suspended') return ['Suspended', 'warn']
  if (p.status === 'left') return [p.leaving_reason || 'Left', 'off']
  if (p.leaving_on) return [`Leaving ${day(p.leaving_on)}`, 'warn']
  return ['Working', 'ok']
}

export const loginText = (login) => ({ on: 'Has login', off: 'Login off', none: 'No login' })[login] || 'No login'

/** Turn the form into what the server accepts: blanks become null. */
export const personBody = (f) => {
  const out = {}
  for (const k of ['full_name', 'phone', 'department_id', 'team', 'job_title', 'property_id', 'employment_type', 'start_date',
    'date_of_birth', 'home_address', 'next_of_kin_name', 'next_of_kin_phone', 'guarantor_name', 'guarantor_phone']) {
    out[k] = String(f[k] ?? '').trim() || null
  }
  out.other_property_ids = (f.other_property_ids || []).filter((p) => p !== f.property_id)
  return out
}

/** two fields side by side, one under the other on a phone */
export const two = (isMobile) => ({ display: 'grid', gridTemplateColumns: isMobile ? 'minmax(0,1fr)' : 'repeat(2, minmax(0,1fr))', gap: 12 })

// ── HR-2: dates, roster boxes and requests ────────────────────────────────
const at = (v) => new Date(`${String(v).slice(0, 10)}T00:00:00`)
const iso = (x) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`
export const addDays = (v, n) => { const x = at(v); x.setDate(x.getDate() + n); return iso(x) }
export const mondayOf = (v) => addDays(v, -((at(v).getDay() + 6) % 7))
export const addMonths = (m, n) => { const x = at(`${m}-01`); x.setMonth(x.getMonth() + n); return iso(x).slice(0, 7) }
export const monthName = (m) => at(`${m}-01`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })
export const dayName = (v) => at(v).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric' })
export const dayLong = (v) => at(v).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })

/** '14 – 20 Dec 2026', '22 Dec', '29 Dec – 4 Jan' */
export const span = (a, b) => {
  if (!a) return ''
  const [x, y] = [at(a), at(b || a)]
  const m = (z) => z.toLocaleDateString('en-GB', { month: 'short' })
  if (iso(x) === iso(y)) return `${x.getDate()} ${m(x)}`
  if (x.getMonth() === y.getMonth()) return `${x.getDate()} – ${y.getDate()} ${m(y)}`
  return `${x.getDate()} ${m(x)} – ${y.getDate()} ${m(y)}`
}

/** '07:00' -> '7a', for the small boxes */
const tiny = (v) => clock(v).replace('am', 'a').replace('pm', 'p')
export const boxHours = (c) => (c?.start2 ? `${tiny(c.start)}–${tiny(c.end)}, ${tiny(c.start2)}–${tiny(c.end2)}` : c?.start ? `${tiny(c.start)} – ${tiny(c.end)}` : '')

/** [label, hours, tone] for one roster box */
export const box = (cell, leave) => {
  if (leave) return ['Leave', '', 'leave']
  if (!cell) return ['', '', 'none']
  if (cell.kind === 'off') return ['Off', '', 'off']
  const tone = cell.start2 ? 'other' : cell.end < cell.start ? 'night' : 'day'
  return [cell.name, boxHours(cell), tone]
}

export const STATUS = { waiting: ['Waiting', 'warn'], asked_colleague: ['Asked colleague', 'warn'], approved: ['Approved', 'ok'], declined: ['Declined', 'bad'], cancelled: ['Cancelled', 'off'] }

export const requestTitle = (r) => (r.kind === 'leave' ? span(r.date_from, r.date_to) : r.kind === 'swap' ? `Swap ${dayLong(r.date_from)}` : r.title)
export const requestSub = (r) => (r.kind === 'leave' ? `${r.type || 'Leave'} · ${r.days} day${r.days === 1 ? '' : 's'}` : r.kind === 'swap' ? `With ${r.with_name}` : r.reason || 'Other')

/** The roster as plain text, for sending to people who have no login. */
export const rosterText = (departmentName, view) => {
  const lines = view.people.map((p) => `${p.name}: ${p.cells.filter((c) => !c.gone).map((c) => {
    const [label, hours] = box(c.cell, c.leave)
    return label ? `${dayName(c.day)} ${label}${hours ? ` ${hours}` : ''}` : null
  }).filter(Boolean).join('; ') || 'not set'}`)
  return `${departmentName} roster, ${span(view.days[0], view.days[6])}\n\n${lines.join('\n')}`
}

/** roster box colours */
const BOXES = { day: ['#E6F6EC', '#136C33'], night: ['#E7EFFD', '#1B4FB8'], other: ['#EEF0F4', '#1B1F28'], off: ['#F6F7FA', '#5B6270'], leave: ['#FFF3E0', '#8A5200'], none: ['#fff', '#98A2B3'] }
export const boxColours = (tone) => BOXES[tone] || BOXES.none

/** the row of summary cards */
export const stats = (isMobile) => ({ display: 'grid', gap: 10, gridTemplateColumns: isMobile ? 'repeat(2, minmax(0,1fr))' : 'repeat(4, minmax(0,1fr))' })

// ── HR-3: attendance ──────────────────────────────────────────────────────
/** '07:24' -> '7:24am', nothing -> a dash */
export const shortTime = (v) => clock(v) || '—'
/** [text, tone] for a person on today's list */
export const dutyTag = (p) => ({
  on: ['On duty', 'ok'], late: [`Late ${p.late_min} min`, 'warn'], not_in: ['Not clocked in', 'warn'], due: ['Not started', 'off'], absent: ['Absent', 'bad'],
  out: [`Out ${shortTime(p.out)}`, 'off'], no_out: ['No clock out', 'warn'],
}[p.state] || ['', 'off'])

// ── HR-4: salary advances ─────────────────────────────────────────────────
/** '2026-12' -> 'December' */
export const monthWord = (m) => at(`${String(m).slice(0, 7)}-01`).toLocaleDateString('en-GB', { month: 'long' })
/** The salary months a new advance would be taken from. */
export const monthsFrom = (first, n) => Array.from({ length: n }, (_, i) => addMonths(first, i))
export const listWords = (words) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`)
/** Whole-naira instalments, the last one takes what is left (same rule as the server). */
export const instalment = (amount, months) => Math.floor(amount / months) || amount
/** What a typed amount means: '₦60,000' -> 60000, nonsense -> 0 */
export const amountOf = (text) => { const v = Number(String(text || '').replace(/[,\s₦]/g, '')); return Number.isFinite(v) && v > 0 ? v : 0 }
/** [words, tone] for an advance, as the owner sees it */
export const advanceTag = (a, month) => {
  if (a.status === 'waiting') return ['Waiting', 'warn']
  if (a.status === 'approved') return ['Not paid yet', 'warn']
  if (a.status === 'finished') return ['Finished', 'off']
  if (a.status === 'declined') return ['Declined', 'bad']
  if (a.leaving) return ['Leaving, still owes', 'bad']
  if (a.skipped) return [`${a.skipped} skipped`, 'warn']
  if (a.first_month > month && !a.paid_back) return [`Starts ${monthWord(a.first_month)}`, 'off']
  return ['Running', 'ok']
}

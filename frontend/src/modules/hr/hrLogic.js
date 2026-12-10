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

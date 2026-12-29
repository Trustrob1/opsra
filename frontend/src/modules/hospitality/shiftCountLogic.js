// SHIFT-COUNT-1: how a shift count reads.
import { qty } from './stockSheetLogic.js'

export function diffText(d, unit) {
  if (d === null || d === undefined) return 'Not counted'
  if (d === 0) return '✓ Matches'
  return `${qty(d, unit)} ${d < 0 ? 'short' : 'over'}`
}

export const STATUS = { counting: 'Still counting', sent: 'Waiting to be accepted', accepted: 'Accepted' }

export function resultText(c) {
  if (c.status === 'counting') return `${c.counted} of ${c.items} counted`
  const parts = [c.short ? `${c.short} short` : '', c.over ? `${c.over} over` : ''].filter(Boolean)
  return parts.length ? parts.join(' · ') : 'All match'
}

/** What was typed, as a whole number, or null when the box is empty. */
export const typed = (v) => (/^\d+$/.test(String(v).trim()) ? Number(v) : null)

export const stamp = (v) => (v ? new Date(v).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Lagos' }) : '')

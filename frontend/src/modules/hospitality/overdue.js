/**
 * frontend/src/modules/hospitality/overdue.js
 * OVERDUE-1 — a guest still checked in after the departure date. Opsra never checks anyone out by itself, so the screens
 * say so in red instead of "In house".
 */
import { isoToday, niceDay } from '../../services/hospitality.service'

export const isOverdue = (r, today = isoToday()) => r?.status === 'checked_in' && !!r.check_out && String(r.check_out).slice(0, 10) < today
export const statusText = (r, words) => (isOverdue(r) ? `Overdue since ${niceDay(r.check_out)}` : words)
export const OVERDUE_LOOK = ['#FBE4E4', '#8A1C1C']   // background, text

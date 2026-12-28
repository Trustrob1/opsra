/**
 * frontend/src/modules/hospitality/overdue.js
 * OVERDUE-1 — a guest still checked in after the departure date. Opsra never checks anyone out by itself, so the screens
 * say so in red instead of "In house".
 */
import { isoToday, niceDay } from '../../services/hospitality.service'

export const isOverdue = (r, today = isoToday()) => r?.status === 'checked_in' && !!r.check_out && String(r.check_out).slice(0, 10) < today
// JOIN-STAY-1: a booking whose night was added to another stay is not a cancellation
export const isJoined = (r) => r?.status === 'cancelled' && r.cancel_reason === 'Joined into another stay'
export const statusText = (r, words) => (isJoined(r) ? 'Joined to another stay' : isOverdue(r) ? `Overdue since ${niceDay(r.check_out)}` : words)
export const OVERDUE_LOOK = ['#FBE4E4', '#8A1C1C']   // background, text

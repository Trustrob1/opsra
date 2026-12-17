/**
 * frontend/src/utils/hotelPlan.js
 * PLAN-HOTEL-1 - what this hotel's plan opens, for hiding and padlocking screens. null = nothing is locked (plans switched
 * off, or not on a hotel plan). This only decides what is SHOWN; the server checks every request again.
 */
import { useSyncExternalStore } from 'react'

let plan = null
const subs = new Set()

export function setHotelPlan(next) {
  plan = next && Array.isArray(next.features) ? next : null
  subs.forEach((f) => f())
}
const subscribe = (f) => { subs.add(f); return () => subs.delete(f) }
const get = () => plan

export const useHotelPlan = () => useSyncExternalStore(subscribe, get, get)
export const planOpens = (p, key) => !p || p.features.includes(key)
export function useHotelHas(key) {
  return planOpens(useHotelPlan(), key)
}

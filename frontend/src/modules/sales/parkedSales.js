/**
 * frontend/src/modules/sales/parkedSales.js
 * PARK-1 — set a half-made sale aside on this device and come back to it. Kept in this browser (per signed-in user), up
 * to 10. A parked sale does not hold stock: stock is checked again when the sale is charged. A browser that blocks
 * storage just has no parked sales (the till still works).
 */
import { useCallback, useEffect, useState } from 'react'

const MAX = 10
const keyFor = (uid) => `opsra.parked_sales.${uid || 'me'}`

const read = (k) => {
  try {
    const v = JSON.parse(window.localStorage.getItem(k) || '[]')
    return Array.isArray(v) ? v.filter((p) => p && p.id && p.form && Array.isArray(p.form.items)) : []
  } catch { return [] }
}
const write = (k, list) => { try { window.localStorage.setItem(k, JSON.stringify(list)); return true } catch { return false } }

export function useParkedSales(uid) {
  const k = keyFor(uid)
  const [list, setList] = useState(() => read(k))
  useEffect(() => { setList(read(k)) }, [k])
  const save = useCallback((next) => { const ok = write(k, next); setList(next); return ok }, [k])
  /** Park a form. Returns false when the list is full or storage is blocked. */
  const park = useCallback((form, total) => {
    const cur = read(k)
    if (cur.length >= MAX) return false
    return save([{ id: `p${Date.now()}`, at: new Date().toISOString(), total, form }, ...cur])
  }, [k, save])
  const take = useCallback((id) => {   // returns the parked form and removes it from the list
    const cur = read(k)
    const hit = cur.find((p) => p.id === id)
    if (hit) save(cur.filter((p) => p.id !== id))
    return hit?.form || null
  }, [k, save])
  const drop = useCallback((id) => save(read(k).filter((p) => p.id !== id)), [k, save])
  return { list, park, take, drop, full: list.length >= MAX }
}

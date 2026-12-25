/**
 * frontend/src/modules/hospitality/usePending.js
 * HOSP-9d - asks the server what is waiting for this person (guest orders, calls, kitchen and bar tickets, requests), returns the counts for
 * badges, and plays a sound when a count that the screen watches goes up. The first answer never makes a sound.
 * Light on the server: every 10 seconds while someone is using the screen, every 30 seconds when the tab is hidden or nobody has touched it
 * for 5 minutes, and the server shares one calculation between everyone at the same property.
 */
import { useEffect, useRef, useState } from 'react'
import { getPending } from '../../services/hospitality.service'
import { playAlert } from '../../utils/sound'

const KIND = { late_arrivals: 'order', group_holds_ended: 'order', discount_approvals: 'order', order_changes: 'order', guest_orders: 'order', desk_requests: 'order', hk_requests: 'order', minibar_asks: 'order', kitchen: 'kitchen', bar: 'kitchen', table_calls: 'call', reception_calls: 'call' }
const IDLE_MS = 5 * 60 * 1000

let lastActive = Date.now()
if (typeof window !== 'undefined') {
  ['pointerdown', 'keydown', 'touchstart'].forEach((ev) => window.addEventListener(ev, () => { lastActive = Date.now() }, { passive: true }))
}
const nextDelay = () => (document.visibilityState === 'hidden' || Date.now() - lastActive > IDLE_MS ? 30000 : 10000)

export default function usePending(propertyId, watch = []) {
  const [counts, setCounts] = useState({})
  const prev = useRef(null)
  const key = watch.join(',')
  useEffect(() => {
    if (!propertyId) return undefined
    prev.current = null
    let alive = true
    let timer
    const tick = () => {
      getPending(propertyId).then((c) => {
        if (!alive) return
        const before = prev.current
        if (before) {
          const rose = key.split(',').filter(Boolean).filter((k) => (c[k] || 0) > (before[k] || 0))
          if (rose.length) playAlert(rose.includes('table_calls') || rose.includes('reception_calls') ? 'call' : KIND[rose[0]])
        }
        prev.current = c
        setCounts(c)
      }).catch(() => {})
    }
    const loop = () => { tick(); timer = setTimeout(loop, nextDelay()) }
    const back = () => { if (document.visibilityState === 'visible') { clearTimeout(timer); loop() } }
    loop()
    document.addEventListener('visibilitychange', back)
    return () => { alive = false; clearTimeout(timer); document.removeEventListener('visibilitychange', back) }
  }, [propertyId, key])
  return counts
}

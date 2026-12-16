import { useEffect, useRef, useState } from 'react'
import { playAlert } from '../../utils/sound'
import { getStoreRequests } from '../../services/hospitality.service'

/** Keeps the Requests badge up to date and plays a sound when a new request arrives. */
export default function useStoreWaiting(propertyId, on) {
  const [n, setN] = useState(0)
  const prev = useRef(null)
  useEffect(() => {
    if (!on || !propertyId) return undefined
    let alive = true
    const tick = () => getStoreRequests(propertyId, 'open').then((x) => { if (!alive) return; if (prev.current !== null && x.waiting > prev.current) playAlert('order'); prev.current = x.waiting; setN(x.waiting) }).catch(() => {})
    tick()
    const t = setInterval(tick, 20000)
    return () => { alive = false; clearInterval(t) }
  }, [propertyId, on])
  return [n, setN]
}

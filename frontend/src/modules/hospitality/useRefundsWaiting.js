/** REFUND-1: refunds still to send, for the red number on the menu. Managers only. */
import { useEffect, useState } from 'react'
import { getRefundsWaiting } from '../../services/hospitality.service'

const NONE = { total: 0, properties: [] }

export default function useRefundsWaiting(on) {
  const [data, setData] = useState(NONE)
  useEffect(() => {
    if (!on) { setData(NONE); return undefined }
    let live = true
    const load = () => { getRefundsWaiting().then((r) => { if (live) setData(r?.properties ? r : NONE) }).catch(() => {}) }
    load()
    const t = setInterval(() => { if (document.visibilityState === 'visible') load() }, 30000)
    window.addEventListener('opsra:refunds-changed', load)
    return () => { live = false; clearInterval(t); window.removeEventListener('opsra:refunds-changed', load) }
  }, [on])
  return data
}

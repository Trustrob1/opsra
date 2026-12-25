/** NAV-BADGE-1: items the store has been asked for and not yet given. Asked every 30 seconds while the page is in view, and after a give or decline. */
import { useEffect, useState } from 'react'
import { getStoreWaiting } from '../../services/hospitality.service'

const NONE = { total: 0, properties: [] }

export default function useStockWaiting(on) {
  const [data, setData] = useState(NONE)
  useEffect(() => {
    if (!on) { setData(NONE); return undefined }
    let live = true
    const load = () => { getStoreWaiting().then((r) => { if (live) setData(r?.properties ? r : NONE) }).catch(() => {}) }
    load()
    const t = setInterval(() => { if (document.visibilityState === 'visible') load() }, 30000)
    window.addEventListener('opsra:store-changed', load)
    return () => { live = false; clearInterval(t); window.removeEventListener('opsra:store-changed', load) }
  }, [on])
  return data
}

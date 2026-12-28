/**
 * UpdateNotice.jsx (UPDATE-NOTICE-1) - "A new version of Opsra is ready", for signed-in staff.
 *
 * Asks the server every five minutes, and when someone comes back to the app. Nothing reloads by
 * itself: a half-typed booking is only lost if the person presses Update now.
 */
import { useEffect, useRef, useState } from 'react'
import { Clock, RefreshCw } from 'lucide-react'
import { ds } from '../utils/ds'
import { useIsMobile } from '../hooks/useIsMobile'
import { checkForNewVersion, updateNow } from '../utils/appVersion'

const EVERY_MS = 5 * 60 * 1000
const MIN_GAP_MS = 60 * 1000
const LATER_MS = 30 * 60 * 1000

export default function UpdateNotice() {
  const isMobile = useIsMobile()
  const [ready, setReady] = useState(false)
  const [snoozed, setSnoozed] = useState(false)
  const [busy, setBusy] = useState(false)
  const lastAsked = useRef(0)

  useEffect(() => {
    if (ready) return undefined
    let gone = false
    const ask = async () => {
      if (document.visibilityState === 'hidden' || Date.now() - lastAsked.current < MIN_GAP_MS) return
      lastAsked.current = Date.now()
      if (await checkForNewVersion() && !gone) setReady(true)
    }
    ask()
    const timer = setInterval(ask, EVERY_MS)
    document.addEventListener('visibilitychange', ask)
    window.addEventListener('focus', ask)
    return () => {
      gone = true
      clearInterval(timer)
      document.removeEventListener('visibilitychange', ask)
      window.removeEventListener('focus', ask)
    }
  }, [ready])

  useEffect(() => {
    if (!snoozed) return undefined
    const timer = setTimeout(() => setSnoozed(false), LATER_MS)
    return () => clearTimeout(timer)
  }, [snoozed])

  if (!ready || snoozed) return null

  const button = (primary) => ({
    display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8,
    minHeight: isMobile ? 52 : 44, padding: '0 18px', borderRadius: 10, cursor: 'pointer',
    fontFamily: ds.fontDm, fontSize: 16, fontWeight: 700,
    border: primary ? 'none' : `1px solid ${ds.border}`,
    background: primary ? ds.teal : 'white', color: primary ? 'white' : ds.tealDark,
  })

  return (
    <div role="status" style={{
      position: 'fixed', zIndex: 3000, boxSizing: 'border-box',
      ...(isMobile
        ? { left: 10, right: 10, bottom: 'calc(84px + env(safe-area-inset-bottom))' }
        : { right: 28, bottom: 28, width: 420 }),
      background: 'white', border: `2px solid ${ds.teal}`, borderRadius: 14, padding: 16,
      boxShadow: '0 14px 34px rgba(11,27,43,0.22)', fontFamily: ds.fontDm, color: ds.dark,
    }}>
      <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
        <span style={{ width: 36, height: 36, borderRadius: 10, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: ds.mint, color: ds.tealDark }}>
          <RefreshCw size={19} />
        </span>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 17, fontWeight: 700 }}>{busy ? 'Updating Opsra' : 'A new version of Opsra is ready'}</div>
          <div style={{ fontSize: 14, color: ds.gray, marginTop: 2 }}>
            {busy ? 'Downloading the new version. Do not close the app.' : 'Save anything you are typing, then update. It takes a few seconds.'}
          </div>
        </div>
      </div>
      {busy ? (
        <div aria-hidden="true" style={{ height: 8, borderRadius: 999, background: ds.border, marginTop: 14, overflow: 'hidden' }}>
          <style>{'@keyframes opsraUpdate { from { width: 10% } to { width: 95% } }'}</style>
          <div style={{ height: 8, borderRadius: 999, background: ds.teal, animation: 'opsraUpdate 12s ease-out forwards' }} />
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: isMobile ? 'column' : 'row', gap: 8, marginTop: 14 }}>
          <button type="button" style={button(true)} onClick={() => { setBusy(true); updateNow() }}><RefreshCw size={18} />Update now</button>
          <button type="button" style={button(false)} onClick={() => setSnoozed(true)}><Clock size={18} />Later</button>
        </div>
      )}
    </div>
  )
}

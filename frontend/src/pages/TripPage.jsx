/**
 * frontend/src/pages/TripPage.jsx
 * ROOM-REQ-1 - the page an outside driver (airport pickup, taxi) opens from the link the hotel sends. No login, no money:
 * the driver sees the trip, taps Accept, On my way, Picked up and Done. The price is agreed between guest and driver, outside Opsra;
 * the driver may note the fare they agreed. The link stops working when the trip is done or declined.
 */
import { useCallback, useEffect, useState } from 'react'
import { ui } from './GuestMenu'
import { getTrip, tripAct, stayError } from '../services/stay.service'
import { nextTripStep } from './tripLogic'

const { NAVY, BLUE, GREY, LINE, RED, page, shell, card, primary, ghost, input } = ui
const LABEL = { sent: 'New trip', accepted: 'Accepted', on_way: 'On the way', picked_up: 'Guest picked up', done: 'Done' }

export default function TripPage({ token }) {
  const [t, setT] = useState(null)
  const [err, setErr] = useState('')
  const [ended, setEnded] = useState('')
  const [busy, setBusy] = useState(false)
  const [fare, setFare] = useState('')
  const load = useCallback(() => { getTrip(token).then((x) => { setT(x); setErr('') }).catch((e) => { if (e?.response?.status === 410 || e?.response?.status === 404) setEnded(stayError(e, 'This link is not working any more.')); else setErr(stayError(e)) }) }, [token])
  useEffect(() => { document.title = 'Trip request'; load() }, [load])
  const act = async (action) => {
    setBusy(true); setErr('')
    try {
      const fareKobo = action === 'done' && fare ? Math.round(Number(fare) * 100) : undefined
      const r = await tripAct(token, action, fareKobo)
      if (action === 'decline' || action === 'done') setEnded(action === 'done' ? 'Thank you. The trip is closed.' : 'Thank you. We have told the hotel.')
      else setT((x) => ({ ...x, status: r.status || x.status }))
    } catch (e) { setErr(stayError(e)) } finally { setBusy(false) }
  }
  if (ended) return <div style={page}><div style={shell}><div style={card} role="status">{ended}</div></div></div>
  if (!t) return <div style={page}><div style={shell}>{err ? <div style={card} role="alert">{err}</div> : 'Loading…'}</div></div>
  const step = nextTripStep(t.status)
  return (
    <div style={page}><div style={shell} aria-live="polite">
      <div style={{ fontSize: 13, color: GREY }}>{t.property}</div>
      <div style={{ fontSize: 28, lineHeight: 1.05, margin: '6px 0 12px' }}><span style={{ fontWeight: 300 }}>Trip </span><span style={{ fontWeight: 900 }}>request</span></div>
      <div style={card}>
        <div style={{ fontWeight: 800, fontSize: 18 }}>{t.title}</div>
        <div style={{ color: GREY, marginTop: 4 }}>{[t.guest && `Guest: ${t.guest}`, t.room && `Room ${t.room}`, t.when && `When: ${t.when}`, t.option].filter(Boolean).join(' · ')}</div>
        {t.note && <div style={{ marginTop: 8 }}>{t.note}</div>}
        {t.address && <div style={{ marginTop: 8, color: GREY, fontSize: 14 }}>Pick up at: {t.address}</div>}
        <div style={{ marginTop: 10, paddingTop: 10, borderTop: `1px solid ${LINE}`, fontWeight: 700 }}>Status: {LABEL[t.status] || t.status}</div>
      </div>
      <p style={{ color: GREY, fontSize: 13 }}>You agree the price with the guest and they pay you directly. The hotel does not take any money here.</p>
      {step.next === 'done' && <div style={card}><label htmlFor="tr-fare" style={{ fontWeight: 700, display: 'block' }}>Fare you agreed (₦, optional)</label><input id="tr-fare" inputMode="decimal" style={input} value={fare} onChange={(e) => setFare(e.target.value.replace(/[^\d.]/g, ''))} /></div>}
      {err && <div role="alert" style={{ color: RED, marginBottom: 10 }}>{err}</div>}
      <button type="button" style={{ ...primary, background: BLUE, opacity: busy ? 0.6 : 1 }} disabled={busy} onClick={() => act(step.next)}>{busy ? 'One moment…' : step.label}</button>
      {step.canDecline && <button type="button" style={{ ...ghost, marginTop: 10, color: NAVY, opacity: busy ? 0.6 : 1 }} disabled={busy} onClick={() => act('decline')}>I cannot do this trip</button>}
    </div></div>
  )
}

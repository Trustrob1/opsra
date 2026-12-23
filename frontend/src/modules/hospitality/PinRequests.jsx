/**
 * frontend/src/modules/hospitality/PinRequests.jsx
 * ROOMPIN-1 - guests who tapped "I forgot my PIN". Reception checks it is the guest (calls the room or sees them, name matches the booking),
 * ticks both boxes, then approves: the new PIN is emailed, or (no email) shown once on screen with a printed slip. Nothing shows when the queue is empty.
 */
import { useCallback, useEffect, useState } from 'react'
import { ds } from '../../utils/ds'
import { btnP, btnG, errBox } from '../inventory/stockUi'
import { getPinRequests, approvePinRequest, declinePinRequest, hospError } from '../../services/hospitality.service'
import { PinOnce } from './RoomPinCard'

function Row({ x, phone, onDone }) {
  const [called, setCalled] = useState(false)
  const [nameOk, setNameOk] = useState(false)
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const [once, setOnce] = useState(null)
  const ready = called && nameOk && !busy
  const go = async (mode) => {
    setBusy(mode); setErr('')
    try {
      const out = await approvePinRequest(x.id, mode, { called, name_matches: nameOk })
      if (mode === 'show') setOnce(out); else onDone(`A new PIN was emailed for room ${x.room_number}.`)
    } catch (e) { setErr(hospError(e)) } finally { setBusy('') }
  }
  const no = async () => { setBusy('no'); setErr(''); try { await declinePinRequest(x.id); onDone(`Request for room ${x.room_number} declined.`) } catch (e) { setErr(hospError(e)) } finally { setBusy('') } }
  return (
    <div style={{ borderTop: `1px solid ${ds.border}`, padding: '12px 0', display: 'grid', gap: 8 }}>
      <div style={{ fontWeight: 700 }}>Room {x.room_number} · {x.guest_name}</div>
      <label style={{ display: 'flex', gap: 10, alignItems: 'center', fontSize: 14, minHeight: 36 }}><input type="checkbox" checked={called} onChange={(e) => setCalled(e.target.checked)} style={{ width: 20, height: 20 }} /> I called the room or saw the guest</label>
      <label style={{ display: 'flex', gap: 10, alignItems: 'center', fontSize: 14, minHeight: 36 }}><input type="checkbox" checked={nameOk} onChange={(e) => setNameOk(e.target.checked)} style={{ width: 20, height: 20 }} /> The name they gave matches the booking</label>
      {err && <div role="alert" style={errBox}>{err}</div>}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {x.has_email && <button type="button" style={{ ...btnP, minHeight: 44, opacity: ready ? 1 : 0.5 }} disabled={!ready} onClick={() => go('email')}>{busy === 'email' ? 'Sending…' : 'Approve and email the PIN'}</button>}
        <button type="button" style={{ ...(x.has_email ? btnG : btnP), minHeight: 44, opacity: ready ? 1 : 0.5 }} disabled={!ready} onClick={() => go('show')}>{busy === 'show' ? 'One moment…' : 'Approve and show once'}</button>
        <button type="button" style={{ ...btnG, minHeight: 44 }} disabled={!!busy} onClick={no}>Decline</button>
      </div>
      {once && <PinOnce data={once} phone={phone} onDone={() => { setOnce(null); onDone(`A new PIN was given for room ${x.room_number}.`) }} />}
    </div>
  )
}

export default function PinRequests({ phone, canAct }) {
  const [rows, setRows] = useState([])
  const [said, setSaid] = useState('')
  const load = useCallback(() => { if (canAct) getPinRequests().then(setRows).catch(() => setRows([])) }, [canAct])
  useEffect(() => {
    load()
    const t = setInterval(() => { if (document.visibilityState === 'visible') load() }, 60000)
    return () => clearInterval(t)
  }, [load])
  if (!canAct || (rows.length === 0 && !said)) return null
  return (
    <section aria-label="Room PIN requests" style={{ background: '#fff', border: `1px solid ${ds.border}`, borderRadius: 14, padding: phone ? 12 : 16, margin: '8px 10px' }}>
      <b style={{ fontSize: 15.5 }}>Room PIN requests {rows.length > 0 && <span style={{ color: ds.gray, fontWeight: 600 }}>({rows.length})</span>}</b>
      {said && <div role="status" style={{ background: '#DDF3E6', color: '#136B3A', borderRadius: 10, padding: '8px 12px', fontSize: 14, fontWeight: 600, margin: '8px 0' }}>{said}</div>}
      {rows.map((x) => <Row key={x.id} x={x} phone={phone} onDone={(m) => { setSaid(m); load() }} />)}
    </section>
  )
}

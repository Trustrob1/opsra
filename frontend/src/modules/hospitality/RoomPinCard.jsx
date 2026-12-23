/**
 * frontend/src/modules/hospitality/RoomPinCard.jsx
 * ROOMPIN-1 - reception's side of the room PIN. The PIN is never readable: "Send a new PIN" emails it to the booking's email, and for a guest
 * with no email "Generate PIN to show once" puts it on the screen one time with a printed slip. Also here: unlock a room after too many wrong tries,
 * and PinOnce, the one-time screen (used by the request queue as well).
 */
import { useState } from 'react'
import { ds } from '../../utils/ds'
import { btnP, btnG, errBox } from '../inventory/stockUi'
import { issueRoomPin, unlockRoomPin, hospError } from '../../services/hospitality.service'
import { Dialog } from './BookingScreenParts'

const esc = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))

/** Opens a small print window with the slip for the guest. The PIN goes into the page text only, never into an address. */
function printSlip(x) {
  const w = window.open('', '_blank', 'width=420,height=560')
  if (!w) return false
  w.document.write(`<!doctype html><title>Room PIN</title><body style="font-family:system-ui,sans-serif;padding:28px;text-align:center;color:#14213D">
<div style="font-size:15px;color:#667">${esc(x.property)}</div>
<div style="font-size:22px;font-weight:800;margin:6px 0 2px">Room ${esc(x.room)}</div>
<div style="font-size:15px;color:#667;margin-bottom:22px">${esc(x.guest_name)}</div>
<div style="font-size:14px">Your room PIN</div>
<div style="font-size:48px;font-weight:800;letter-spacing:.2em;margin:8px 0 22px">${esc(x.pin_spaced)}</div>
<div style="font-size:14px;line-height:1.5;text-align:left">Scan the QR code in your room. Browse the menu freely. You are asked for this PIN only when you charge something to your room.<br><br>Keep it private. If you lose it, ask reception for a new one.</div>
</body>`)
  w.document.close(); w.focus(); w.print()
  return true
}

/** The one-time screen: shows the PIN once. Closing it forgets the PIN here, and nothing on the server can show it again. */
export function PinOnce({ data, phone, onDone }) {
  const [given, setGiven] = useState(false)
  const [warn, setWarn] = useState('')
  return (
    <Dialog title="Room PIN, shown once" subtitle={`Room ${data.room} · ${data.guest_name}`} phone={phone} onClose={() => { if (given) onDone(); else setWarn('Give the guest the PIN first. It cannot be shown again.') }}>
      <div style={{ textAlign: 'center', background: '#F6F7FA', borderRadius: 14, padding: '18px 10px', margin: '4px 0 14px' }}>
        <div style={{ fontSize: 40, fontWeight: 800, letterSpacing: '.2em', color: ds.dark }} aria-label={`PIN ${data.pin_spaced}`}>{data.pin_spaced}</div>
        <div style={{ color: ds.gray, fontSize: 13.5, marginTop: 4 }}>Read it to the guest or hand them the slip. We do not keep it anywhere you can read.</div>
      </div>
      {warn && <div role="alert" style={errBox}>{warn}</div>}
      <div style={{ display: 'grid', gap: 10 }}>
        <button type="button" style={btnG} onClick={() => { if (!printSlip(data)) setWarn('Your browser blocked the print window. Allow pop-ups, or read the PIN to the guest.') }}>Print slip for the guest</button>
        <label style={{ display: 'flex', gap: 10, alignItems: 'center', fontSize: 14.5, fontWeight: 600, minHeight: 44 }}>
          <input type="checkbox" checked={given} onChange={(e) => { setGiven(e.target.checked); setWarn('') }} style={{ width: 20, height: 20 }} /> I have given the PIN to the guest
        </label>
        <button type="button" style={{ ...btnP, opacity: given ? 1 : 0.5 }} disabled={!given} onClick={onDone}>Done</button>
      </div>
    </Dialog>
  )
}

export default function RoomPinCard({ r, phone, onChanged }) {
  const pin = r.room_pin || { state: 'none' }
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const [note, setNote] = useState('')
  const [once, setOnce] = useState(null)
  const act = async (key, fn) => {
    setBusy(key); setErr(''); setNote('')
    try { await fn() } catch (e) { setErr(hospError(e)) } finally { setBusy('') }
  }
  const email = () => act('email', async () => { await issueRoomPin(r.id, 'email'); setNote('A new PIN was emailed to the guest. The old one no longer works.'); onChanged() })
  const show = () => act('show', async () => { setOnce(await issueRoomPin(r.id, 'show')); onChanged() })
  const unlock = () => act('unlock', async () => { await unlockRoomPin(r.id); setNote('The room is unlocked. The guest can try their PIN again.'); onChanged() })
  const line = pin.state === 'none' ? 'No PIN yet.' : `A PIN is set${pin.sent_to ? ` (${pin.sent_to})` : ''}.`
  return (
    <section aria-label="Room PIN" style={{ background: '#fff', border: `1px solid ${ds.border}`, borderRadius: 14, padding: phone ? 12 : 16, display: 'grid', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <b style={{ fontSize: 15.5 }}>Room PIN</b>
        <span style={{ fontSize: 13.5, color: pin.locked ? '#9B1C1C' : ds.gray, fontWeight: pin.locked ? 700 : 500 }}>{pin.locked ? 'Locked after wrong tries' : line}</span>
      </div>
      <div style={{ fontSize: 13.5, color: ds.gray, lineHeight: 1.45 }}>The guest needs it to bill an order to the room. Nobody here can read it.</div>
      {err && <div role="alert" style={errBox}>{err}</div>}
      {note && <div role="status" style={{ background: '#DDF3E6', color: '#136B3A', borderRadius: 10, padding: '8px 12px', fontSize: 14, fontWeight: 600 }}>{note}</div>}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {pin.has_email && <button type="button" style={{ ...btnG, minHeight: 44 }} disabled={!!busy} onClick={email}>{busy === 'email' ? 'Sending…' : 'Send a new PIN to the email'}</button>}
        <button type="button" style={{ ...btnG, minHeight: 44 }} disabled={!!busy} onClick={show}>{busy === 'show' ? 'One moment…' : pin.has_email ? 'Generate PIN to show once' : 'Generate PIN (no email on file)'}</button>
        {pin.locked && <button type="button" style={{ ...btnP, minHeight: 44 }} disabled={!!busy} onClick={unlock}>{busy === 'unlock' ? 'Unlocking…' : 'Unlock the room'}</button>}
      </div>
      {once && <PinOnce data={once} phone={phone} onDone={() => setOnce(null)} />}
    </section>
  )
}

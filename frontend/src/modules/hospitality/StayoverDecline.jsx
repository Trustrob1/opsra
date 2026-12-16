/**
 * frontend/src/modules/hospitality/StayoverDecline.jsx
 * STAYOVER-1 - "Guest declined service": the guest does not want the room cleaned today. The stay-over job is cancelled and the room goes back to clean.
 * A bottom sheet on a phone, a centred window on a laptop.
 */
import { useState } from 'react'
import { ds } from '../../utils/ds'
import { lab, inp, btnP, btnG, disabled, errBox } from '../inventory/stockUi'
import { useIsMobile } from '../../hooks/useIsMobile'
import { declineStayover, hospError } from '../../services/hospitality.service'

export default function StayoverDecline({ unit, onClose, onDone }) {
  const phone = useIsMobile()
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const go = async () => {
    setBusy(true); setErr('')
    try { await declineStayover(unit.id, note.trim()); onDone(unit) } catch (e) { setErr(hospError(e)); setBusy(false) }
  }
  return (
    <div role="presentation" onClick={onClose} style={{ position: 'fixed', inset: 0, zIndex: ds.z.modal + 5, background: 'rgba(15,27,45,.45)', display: 'flex', alignItems: phone ? 'flex-end' : 'center', justifyContent: 'center' }}>
      <div role="dialog" aria-modal="true" aria-label={`Room ${unit.number}, guest declined service`} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => { if (e.key === 'Escape') onClose() }}
        style={{ width: phone ? '100%' : 440, background: '#fff', borderRadius: phone ? '18px 18px 0 0' : 18, padding: '16px 16px 22px', boxSizing: 'border-box', display: 'grid', gap: 12 }}>
        <div><div style={{ fontSize: 19, fontWeight: 800, color: ds.dark }}>Room {unit.number}{unit.stay?.guest_name ? ` · ${unit.stay.guest_name}` : ''}</div>
          <div style={{ fontSize: 13.5, color: ds.gray }}>Stay-over{unit.stay ? ` · night ${unit.stay.night}` : ''}</div></div>
        <div style={{ fontSize: 14.5, lineHeight: 1.5, color: ds.dark }}>The guest does not want the room cleaned today. The room goes back to clean and no cleaning job is made.</div>
        <div><label style={lab} htmlFor="sd-note">Note (optional)</label>
          <input id="sd-note" autoFocus style={{ ...inp, minHeight: 44 }} maxLength={200} placeholder="e.g. Do not disturb sign on the door" value={note} onChange={(e) => setNote(e.target.value)} /></div>
        {err && <div style={errBox} role="alert">{err}</div>}
        <button type="button" style={disabled({ ...btnP, minHeight: 48, justifyContent: 'center' }, busy)} disabled={busy} onClick={go}>{busy ? 'Saving…' : 'Guest declined service'}</button>
        <button type="button" style={{ ...btnG, minHeight: 48, justifyContent: 'center' }} onClick={onClose}>Cancel</button>
      </div>
    </div>)
}

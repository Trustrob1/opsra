/**
 * frontend/src/modules/hospitality/StayoverSetup.jsx
 * STAYOVER-1 / STAYOVER-2 - Housekeeping > Setup > Stay-over cleaning: rooms with a guest staying turn dirty by themselves
 * every N days at a set time, so housekeeping sees them and cleans them. Off until a manager switches it on.
 * Only the stay-over choices are sent when saving; the rest of the hotel settings stay as they are.
 */
import Loading from '../../components/Loading'
import { useEffect, useState } from 'react'
import { ds } from '../../utils/ds'
import { card, lab, inp, btnP, disabled } from '../inventory/stockUi'
import { getHospSettings, saveHospSettings, hospError } from '../../services/hospitality.service'

const note = { margin: '0 0 12px', color: ds.gray, fontSize: 13.5 }
const check = { display: 'flex', alignItems: 'center', gap: 10, minHeight: 44, fontSize: 15, color: ds.dark }

export default function StayoverSetup({ property, canManage, setErr }) {
  const [f, setF] = useState(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  useEffect(() => {
    let alive = true
    getHospSettings(property.id).then((s) => { if (alive) setF({ enabled: !!s.stayover_enabled, days: String(s.stayover_every_days ?? 1), time: s.stayover_time || '07:00' }) })
      .catch((e) => { if (alive) setErr(hospError(e)) })
    return () => { alive = false }
  }, [property.id, setErr])
  const set = (k, v) => { setF((x) => ({ ...x, [k]: v })); setMsg('') }
  const save = async () => {
    setBusy(true); setErr(''); setMsg('')
    try {
      const s = await saveHospSettings(property.id, {
        stayover_enabled: !!f.enabled,
        stayover_every_days: Math.min(7, Math.max(1, Math.round(Number(f.days) || 1))),
        stayover_time: /^([01]\d|2[0-3]):[0-5]\d$/.test(f.time) ? f.time : '07:00',
      })
      setF({ enabled: !!s.stayover_enabled, days: String(s.stayover_every_days ?? 1), time: s.stayover_time || '07:00' })
      setMsg('Saved.')
    } catch (e) { setErr(hospError(e, 'Could not save.')) } finally { setBusy(false) }
  }
  if (!f) return <div style={{ color: ds.gray }}><Loading icon="hotel" text="Getting your settings…" /></div>
  const off = !canManage
  const n = Number(f.days)
  return (
    <section style={{ ...card, display: 'grid', gap: 12 }} aria-label="Stay-over cleaning">
      <h3 style={{ margin: 0, fontSize: 18, color: ds.dark }}>Stay-over cleaning</h3>
      <p style={{ ...note, margin: 0 }}>Rooms with a guest staying turn dirty by themselves, so housekeeping sees them and cleans them.</p>
      {off && <p style={{ ...note, margin: 0 }}>Only the owner, an admin or a manager can change this.</p>}
      <label style={check}><input type="checkbox" disabled={off} checked={f.enabled} onChange={(e) => set('enabled', e.target.checked)} />Clean rooms with guests staying</label>
      {f.enabled && (
        <div style={{ display: 'grid', gap: 12, maxWidth: 360 }}>
          <div><label style={lab} htmlFor="so-days">Clean every</label>
            <select id="so-days" style={inp} disabled={off} value={f.days} onChange={(e) => set('days', e.target.value)}>
              {[1, 2, 3, 4, 5, 6, 7].map((d) => <option key={d} value={String(d)}>{d === 1 ? '1 day' : `${d} days`}</option>)}</select>
            <div style={{ ...note, margin: '6px 0 0' }}>{n === 1 ? 'Every morning.' : `Every ${n} days after the guest arrives.`}</div></div>
          <div><label style={lab} htmlFor="so-time">Start time (hotel time)</label>
            <input id="so-time" style={inp} type="time" disabled={off} value={f.time} onChange={(e) => set('time', e.target.value)} /></div>
        </div>)}
      <p style={{ ...note, margin: 0 }}>Rooms are skipped when the guest arrives or leaves that day, when the room is out of service, and when it is already dirty, being cleaned or waiting for a check.</p>
      {!off && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <button type="button" style={disabled({ ...btnP, minHeight: 44, padding: '0 24px' }, busy)} disabled={busy} onClick={save}>Save</button>
          {msg && <span role="status" style={{ color: '#1B6B3A', fontWeight: 700, fontSize: 14 }}>{msg}</span>}
        </div>)}
    </section>
  )
}

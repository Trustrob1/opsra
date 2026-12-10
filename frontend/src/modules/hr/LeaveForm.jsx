/** HR-1 — someone is leaving or is suspended: what to collect, the login, and who takes over their work. */
import { useState } from 'react'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { inp, btnP, btnG, disabled } from '../invoices/invoiceUi'
import { Panel, Field, ErrorBox } from '../accounts/accountsUi'
import { deactivateStaff, hrError } from '../../services/hr.service'
import { REASONS, two } from './hrLogic'

export default function LeaveForm({ setup, person, onClose, onSaved }) {
  const isMobile = useIsMobile()
  const out = person.items.filter((i) => !i.returned_on)
  const [action, setAction] = useState('leave')
  const [date, setDate] = useState(setup.today)
  const [backOn, setBackOn] = useState('')
  const [reason, setReason] = useState('resigned')
  const [note, setNote] = useState('')
  const [off, setOff] = useState(true)
  const [returned, setReturned] = useState([])
  const [handover, setHandover] = useState({})
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const others = setup.logins.filter((u) => u.id !== person.user_id)
  const later = action === 'leave' && date > setup.today

  const save = async () => {
    setBusy(true); setErr('')
    try {
      await deactivateStaff(person.id, {
        action, date: date || setup.today, note: note.trim() || null, switch_off_login: off, returned_item_ids: returned,
        handover: Object.fromEntries(Object.entries(handover).filter(([, v]) => v)),
        ...(action === 'leave' ? { reason } : { back_on: backOn || null }),
      })
      onSaved()
    } catch (e) {
      setErr(hrError(e))
      setBusy(false)
    }
  }

  const pick = (id, title, sub) => (
    <button key={id} type="button" aria-pressed={action === id} onClick={() => { setAction(id); setDate(setup.today) }}
      style={{ textAlign: 'left', borderRadius: 10, padding: '10px 12px', cursor: 'pointer', fontFamily: ds.fontDm, color: ds.dark, border: `1.5px solid ${action === id ? ds.teal : ds.border}`, background: action === id ? ds.mint : '#fff' }}>
      <b style={{ fontSize: 14 }}>{title}</b><span style={{ display: 'block', fontSize: 12.5, color: ds.gray }}>{sub}</span>
    </button>
  )
  const line = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '9px 12px', borderBottom: '1px solid #EEF0F4', fontSize: 14 }
  const boxed = { border: `1px solid ${ds.border}`, borderRadius: 12, overflow: 'hidden' }

  return (
    <Panel isMobile={isMobile} onClose={onClose} title={`Deactivate ${person.full_name}`}
      footer={<>
        <button type="button" style={{ ...btnG, flex: 1 }} onClick={onClose}>Cancel</button>
        <button type="button" disabled={busy} style={disabled({ ...btnP, flex: 2 }, busy)} onClick={save}>{busy ? 'Saving…' : action === 'suspend' ? 'Suspend' : later ? 'Save leaving date' : 'Mark as left'}</button>
      </>}>
      <ErrorBox>{err}</ErrorBox>
      {pick('leave', 'Left the business', 'Resigned, dismissed or contract ended')}
      {pick('suspend', 'Suspend for now', 'Stops work and sign-in until you bring them back')}
      {action === 'leave' ? (
        <div style={two(isMobile)}>
          <Field label="Reason"><select style={inp} value={reason} onChange={(e) => setReason(e.target.value)}>{REASONS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></Field>
          <Field label="Last working day"><input style={inp} type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        </div>
      ) : (
        <div style={two(isMobile)}>
          <Field label="From"><input style={inp} type="date" max={setup.today} value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label="Back on (if known)"><input style={inp} type="date" value={backOn} onChange={(e) => setBackOn(e.target.value)} /></Field>
        </div>
      )}
      <Field label="Note (only HR sees this)"><input style={inp} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} /></Field>

      {(out.length > 0 || person.login === 'on') && (
        <div>
          <b style={{ fontSize: 14, display: 'block', marginBottom: 6 }}>{action === 'leave' ? 'Before they go' : 'Meanwhile'}</b>
          <div style={boxed}>
            {action === 'leave' && out.map((i) => (
              <label key={i.id} style={line}>
                <span><b>{i.title}</b><span style={{ display: 'block', fontSize: 12.5, color: ds.gray }}>Tick when returned</span></span>
                <input type="checkbox" checked={returned.includes(i.id)} onChange={(e) => setReturned((r) => (e.target.checked ? [...r, i.id] : r.filter((x) => x !== i.id)))} />
              </label>
            ))}
            {person.login === 'on' && (
              <label style={line}>
                <span><b>{action === 'leave' ? 'Switch off their Opsra login' : 'Pause their Opsra login'}</b><span style={{ display: 'block', fontSize: 12.5, color: ds.gray }}>{action === 'leave' ? 'Frees one user on your plan' : 'They cannot sign in until you bring them back'}</span></span>
                <input type="checkbox" checked={off} onChange={(e) => setOff(e.target.checked)} />
              </label>
            )}
          </div>
        </div>
      )}

      {person.holds.length > 0 && (
        <div>
          <b style={{ fontSize: 14, display: 'block', marginBottom: 6 }}>Hand their work to someone else</b>
          <div style={boxed}>
            {person.holds.map((h) => (
              <div key={h.key} style={line}>
                <span style={{ minWidth: 0 }}><b>{h.title}</b><span style={{ display: 'block', fontSize: 12.5, color: ds.gray }}>{h.sub}</span></span>
                <select aria-label={`Who takes over: ${h.title}`} style={{ ...inp, width: 160, flex: 'none' }} value={handover[h.key] || ''} onChange={(e) => setHandover((x) => ({ ...x, [h.key]: e.target.value }))}>
                  <option value="">Leave as it is</option>
                  {others.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                </select>
              </div>
            ))}
          </div>
          {later && <span style={{ fontSize: 12.5, color: ds.gray }}>The handover happens after the last working day.</span>}
        </div>
      )}
      <div style={{ background: ds.mint, color: ds.tealDark, borderRadius: 10, padding: '10px 12px', fontSize: 13.5, fontWeight: 600 }}>Their file and past work stay in your records.</div>
    </Panel>
  )
}

/** HR-3 — record or correct someone's times. The reason and your name are kept. */
import { useState } from 'react'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { inp, btnP, btnG, disabled } from '../invoices/invoiceUi'
import { Panel, Field, ErrorBox } from '../accounts/accountsUi'
import { markAttendance, hrError } from '../../services/hr.service'
import { dayLong, two } from './hrLogic'

/** target = { staff_id, name, day, time_in, time_out } */
export default function MarkPanel({ target, onClose, onSaved }) {
  const isMobile = useIsMobile()
  const [came, setCame] = useState(target.time_in || '')
  const [left, setLeft] = useState(target.time_out || '')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const save = () => {
    if (!came) { setErr('Give the time they came in.'); return }
    if (!reason.trim()) { setErr('Say why you are recording it.'); return }
    setBusy(true); setErr('')
    markAttendance({ staff_id: target.staff_id, day: target.day, time_in: came, time_out: left || null, reason: reason.trim() })
      .then(onSaved).catch((e) => { setErr(hrError(e)); setBusy(false) })
  }
  return (
    <Panel isMobile={isMobile} onClose={onClose} title={`${target.time_in ? 'Correct' : 'Mark in'} · ${target.name}`}
      footer={<><button type="button" style={{ ...btnG, flex: 1 }} onClick={onClose}>Cancel</button>
        <button type="button" disabled={busy} style={disabled({ ...btnP, flex: 2 }, busy)} onClick={save}>{busy ? 'Saving…' : 'Save'}</button></>}>
      <ErrorBox>{err}</ErrorBox>
      <b style={{ fontSize: 14 }}>{dayLong(target.day)}</b>
      <div style={two(false)}>
        <Field label="Clocked in"><input style={inp} type="time" value={came} onChange={(e) => setCame(e.target.value)} /></Field>
        <Field label="Clocked out"><input style={inp} type="time" value={left} onChange={(e) => setLeft(e.target.value)} /></Field>
      </div>
      <Field label="Reason"><input style={inp} maxLength={200} value={reason} placeholder="No phone" onChange={(e) => setReason(e.target.value)} /></Field>
      <div style={{ fontSize: 12.5, color: ds.gray }}>Leave “Clocked out” empty if they are still working. Your name is kept with the change.</div>
    </Panel>
  )
}

/**
 * HR-2 — ask for time off, a shift swap or something else.
 * With `people` it is HR or a head recording for someone; without, it is your own request.
 */
import { useEffect, useState } from 'react'
import { FileText } from 'lucide-react'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { inp, btnP, btnG, disabled } from '../invoices/invoiceUi'
import { Panel, Field, ErrorBox } from '../accounts/accountsUi'
import { checkLeave, createRequest, getSwapChoices, uploadMyFile, hrError } from '../../services/hr.service'
import { box, dayLong, two } from './hrLogic'

const OTHER = ['Uniform', 'A letter', 'A complaint', 'Something else']

export default function RequestForm({ types, today, people, meStaffId, shifts = [], preset, onClose, onSaved }) {
  const isMobile = useIsMobile()
  const forOthers = !!people
  const [kind, setKind] = useState('leave')
  const [who, setWho] = useState(preset?.staff_id || '')
  const [typeId, setTypeId] = useState(types[0]?.id || '')
  const [from, setFrom] = useState(preset?.day || '')
  const [to, setTo] = useState(preset?.day || '')
  const [reason, setReason] = useState('')
  const [title, setTitle] = useState(OTHER[0])
  const [file, setFile] = useState({ path: '', name: '' })
  const [now, setNow] = useState(true)
  const [day, setDay] = useState('')
  const [choices, setChoices] = useState(null)
  const [withId, setWithId] = useState('')
  const [info, setInfo] = useState(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  const ready = kind === 'leave' && typeId && from && (!forOthers || who)
  const end = to && to >= from ? to : from
  useEffect(() => {
    if (!ready) return undefined
    let live = true
    checkLeave({ staff_id: who || null, leave_type_id: typeId, date_from: from, date_to: end })
      .then((r) => { if (live) setInfo({ ...r, error: '' }) })
      .catch((e) => { if (live) setInfo({ error: hrError(e) }) })
    return () => { live = false }
  }, [ready, who, typeId, from, end])

  const pickDay = (value) => {
    setDay(value); setWithId(''); setChoices(null)
    if (value) getSwapChoices(value).then(setChoices).catch((e) => setErr(hrError(e)))
  }
  const choose = (e) => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    setBusy(true); setErr('')
    uploadMyFile(f).then((r) => setFile({ path: r.path, name: f.name })).catch((x) => setErr(hrError(x, 'Could not save the file.'))).finally(() => setBusy(false))
  }

  const mineByOwn = !forOthers || who === meStaffId
  const send = () => {
    setErr('')
    if (forOthers && !who) { setErr('Choose who it is for.'); return }
    const body = { kind, staff_id: who || null, reason: reason.trim() || null, file_path: file.path || null }
    if (kind === 'leave') {
      if (!from) { setErr('Choose the dates.'); return }
      Object.assign(body, { leave_type_id: typeId, date_from: from, date_to: end, approve_now: forOthers && !mineByOwn && now })
    }
    if (kind === 'swap') {
      if (!day || !withId) { setErr('Choose the shift and who takes it.'); return }
      Object.assign(body, { day, with_staff_id: withId })
    }
    if (kind === 'other') body.title = title
    setBusy(true)
    createRequest(body).then(onSaved).catch((e) => { setErr(hrError(e)); setBusy(false) })
  }

  const note = (text, warn) => <div key={text} style={{ background: warn ? '#FFF3E0' : ds.mint, color: warn ? '#8A5200' : ds.tealDark, borderRadius: 10, padding: '9px 12px', fontSize: 13.5, fontWeight: 600 }}>{text}</div>
  const pill = (id, label, current, set) => (
    <button key={id} type="button" aria-pressed={current === id} onClick={() => set(id)}
      style={{ flex: 1, minHeight: 38, border: 0, borderRadius: 8, background: current === id ? '#fff' : 'transparent', boxShadow: current === id ? '0 1px 3px rgba(0,0,0,.12)' : 'none', fontFamily: ds.fontDm, fontWeight: 700, fontSize: 13.5, color: current === id ? ds.dark : ds.gray, cursor: 'pointer' }}>{label}</button>
  )
  const option = (on, key, head, sub, click) => (
    <button key={key} type="button" aria-pressed={on} onClick={click}
      style={{ textAlign: 'left', borderRadius: 10, padding: '9px 12px', cursor: 'pointer', fontFamily: ds.fontDm, color: ds.dark, border: `1.5px solid ${on ? ds.teal : ds.border}`, background: on ? ds.mint : '#fff' }}>
      <b style={{ fontSize: 14 }}>{head}</b><span style={{ display: 'block', fontSize: 12.5, color: ds.gray }}>{sub}</span>
    </button>
  )
  const chosen = choices?.find((c) => c.id === withId)

  return (
    <Panel isMobile={isMobile} onClose={onClose} title="New request"
      footer={<>
        <button type="button" style={{ ...btnG, flex: 1 }} onClick={onClose}>Cancel</button>
        <button type="button" disabled={busy} style={disabled({ ...btnP, flex: 2 }, busy)} onClick={send}>{busy ? 'Sending…' : forOthers ? 'Save' : kind === 'swap' && chosen ? `Ask ${chosen.name.split(' ')[0]}` : 'Send request'}</button>
      </>}>
      <ErrorBox>{err}</ErrorBox>
      {!forOthers && <div style={{ display: 'flex', gap: 4, background: '#EEF0F4', borderRadius: 10, padding: 4 }}>{pill('leave', 'Time off', kind, setKind)}{pill('swap', 'Swap a shift', kind, setKind)}{pill('other', 'Something else', kind, setKind)}</div>}
      {forOthers && (
        <Field label="Who is it for?">
          <select style={inp} value={who} onChange={(e) => { setWho(e.target.value); setInfo(null) }}>
            <option value="">Choose</option>
            {people.map((p) => <option key={p.id} value={p.id}>{p.name}{p.job_title ? ` · ${p.job_title}` : ''}</option>)}
          </select>
        </Field>
      )}
      {kind === 'leave' && <>
        <Field label="Type of leave"><select style={inp} value={typeId} onChange={(e) => setTypeId(e.target.value)}>{types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>
        <div style={two(false)}>
          <Field label="From"><input style={inp} type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label="To"><input style={inp} type="date" min={from} value={end} onChange={(e) => setTo(e.target.value)} /></Field>
        </div>
        {ready && info?.error && note(info.error, true)}
        {ready && info && !info.error && <>
          {note(`${info.days} working day${info.days === 1 ? '' : 's'}.${info.left_after === null || info.left_after === undefined ? '' : ` ${forOthers ? 'They' : 'You'} will have ${Math.max(info.left_after, 0)} of ${Math.max(info.left, 0)} days left.`}`)}
          {info.problems.map((p) => note(p, true))}
          {forOthers && info.warnings.map((w) => note(w, true))}
        </>}
      </>}
      {kind === 'swap' && <>
        <Field label="Which of your shifts?">
          <select style={inp} value={day} onChange={(e) => pickDay(e.target.value)}>
            <option value="">Choose</option>
            {shifts.filter((s) => s.cell?.kind === 'shift' && !s.leave && s.day >= today).map((s) => <option key={s.day} value={s.day}>{dayLong(s.day)} · {box(s.cell)[0]} {box(s.cell)[1]}</option>)}
          </select>
        </Field>
        {day && !choices && !err && <div style={{ color: ds.gray, fontSize: 13.5 }}>Loading…</div>}
        {choices && !choices.length && note('No colleague can take that shift.', true)}
        {choices?.length > 0 && <>
          <b style={{ fontSize: 14 }}>Who takes it?</b>
          {choices.map((c) => option(withId === c.id, c.id, c.name,
            c.cell?.kind === 'shift' ? `On ${c.cell.name.toLowerCase()} that day, so you exchange` : 'Not working that day, so they cover for you', () => setWithId(c.id)))}
        </>}
        {chosen && note(`${chosen.name.split(' ')[0]} is asked first. Then your head of department approves.`)}
      </>}
      {kind === 'other' && <Field label="What do you need?"><select style={inp} value={title} onChange={(e) => setTitle(e.target.value)}>{OTHER.map((o) => <option key={o}>{o}</option>)}</select></Field>}
      <Field label={kind === 'other' ? 'Tell us more' : 'Reason'}><input style={inp} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      {kind === 'leave' && (
        <label style={{ minHeight: 48, border: '1.5px dashed #B9C2D0', borderRadius: 10, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, fontSize: 13.5, fontWeight: 700, cursor: 'pointer', padding: 8, textAlign: 'center' }}>
          <FileText size={17} color={ds.teal} />{file.name || (info?.need_note ? 'Attach a note or photo (needed)' : 'Attach a note or photo (optional)')}
          <input type="file" accept="application/pdf,image/jpeg,image/png,image/webp" onChange={choose} style={{ position: 'absolute', width: 1, height: 1, opacity: 0 }} />
        </label>
      )}
      {kind === 'leave' && forOthers && !mineByOwn && (
        <label style={{ display: 'flex', gap: 10, alignItems: 'center', fontWeight: 700, fontSize: 14 }}>
          <input type="checkbox" checked={now} onChange={(e) => setNow(e.target.checked)} />Approve it now
        </label>
      )}
      {!forOthers && preset?.goes_to && <div style={{ fontSize: 13, color: ds.gray }}>Goes to <b>{preset.goes_to}</b>. You will be told when it is answered.</div>}
    </Panel>
  )
}

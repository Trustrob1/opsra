/** HR-1 — one person: details, documents, items issued, notes and what has happened. */
import Loading from '../../components/Loading'
import { useCallback, useEffect, useState } from 'react'
import { ArrowLeft, FileText, Pencil, Phone, Plus, X } from 'lucide-react'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { card, inp, btnP, btnG, btnDanger, disabled } from '../invoices/invoiceUi'
import { Panel, Field, ErrorBox } from '../accounts/accountsUi'
import { getStaff, getStaffTime, reactivateStaff, removeStaff, addStaffRecord, returnItem, removeRecord, getRecordFile, uploadHrFile, hrError } from '../../services/hr.service'
import { TYPES, day, standing, loginText, box, dayLong, requestTitle, requestSub, STATUS, two } from './hrLogic'
import { Tag, Face, Section, Row, Fact, Empty } from './hrUi'
import { OWED } from '../accounts/accountsUi'
import { nairaShort } from '../invoices/invoiceUi'
import StaffForm from './StaffForm'
import LeaveForm from './LeaveForm'

const KINDS = { note: 'Add a note', item: 'Item issued', document: 'Add a document' }
const NOTE_TYPES = [['note', 'Note'], ['praise', 'Praise'], ['query', 'Query'], ['warning', 'Warning']]
const NOTE_TONE = { praise: 'ok', query: 'warn', warning: 'warn' }

function RecordForm({ staffId, kind, onClose, onSaved }) {
  const isMobile = useIsMobile()
  const [f, setF] = useState({ title: '', category: 'note', on_date: '', expires_on: '', file_path: '' })
  const [fileName, setFileName] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }))
  const choose = (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setBusy(true); setErr('')
    uploadHrFile(file).then((r) => { setF((x) => ({ ...x, file_path: r.path })); setFileName(file.name) })
      .catch((x) => setErr(hrError(x, 'Could not save the file.'))).finally(() => setBusy(false))
  }
  const save = () => {
    setBusy(true); setErr('')
    addStaffRecord(staffId, { kind, title: f.title, ...(kind === 'note' ? { category: f.category } : {}), on_date: f.on_date || null, expires_on: f.expires_on || null, file_path: f.file_path || null })
      .then(onSaved).catch((x) => { setErr(hrError(x)); setBusy(false) })
  }
  return (
    <Panel isMobile={isMobile} onClose={onClose} title={KINDS[kind]}
      footer={<><button type="button" style={{ ...btnG, flex: 1 }} onClick={onClose}>Cancel</button>
        <button type="button" disabled={busy} style={disabled({ ...btnP, flex: 2 }, busy)} onClick={save}>{busy ? 'Saving…' : 'Save'}</button></>}>
      <ErrorBox>{err}</ErrorBox>
      {kind === 'note' && <Field label="Type"><select style={inp} value={f.category} onChange={set('category')}>{NOTE_TYPES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></Field>}
      <Field label={kind === 'note' ? 'What happened' : kind === 'item' ? 'What was given' : 'Document name'}>
        <input style={inp} maxLength={300} value={f.title} onChange={set('title')} placeholder={kind === 'item' ? 'Uniform, 2 sets' : kind === 'document' ? 'ID card, contract, certificate' : ''} />
      </Field>
      <div style={two(isMobile)}>
        <Field label={kind === 'item' ? 'Given on' : 'Date'}><input style={inp} type="date" value={f.on_date} onChange={set('on_date')} /></Field>
        {kind === 'document' && <Field label="Ends on (if it does)"><input style={inp} type="date" value={f.expires_on} onChange={set('expires_on')} /></Field>}
      </div>
      {kind === 'document' && (
        <label style={{ minHeight: 56, border: '1.5px dashed #B9C2D0', borderRadius: 10, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, fontWeight: 700, fontSize: 14, cursor: 'pointer', padding: 8, textAlign: 'center' }}>
          <FileText size={18} color={ds.teal} />{fileName || (busy ? 'Saving the file…' : 'Choose a PDF or photo (up to 8 MB)')}
          <input type="file" accept="application/pdf,image/jpeg,image/png,image/webp" onChange={choose} style={{ position: 'absolute', width: 1, height: 1, opacity: 0 }} />
        </label>
      )}
    </Panel>
  )
}

export default function StaffPage({ setup, staffId, onBack, onChanged }) {
  const isMobile = useIsMobile()
  const [p, setP] = useState(null)
  const [time, setTime] = useState(null)
  const [err, setErr] = useState('')
  const [open, setOpen] = useState('')          // edit | login | leave | note | item | document
  const [tick, setTick] = useState(0)

  useEffect(() => {
    let live = true
    getStaff(staffId).then((r) => { if (live) setP(r) }).catch((e) => { if (live) setErr(hrError(e, 'Could not load this person.')) })
    getStaffTime(staffId).then((r) => { if (live) setTime(r) }).catch(() => { /* the rest of the page still shows */ })
    return () => { live = false }
  }, [staffId, tick])
  const saved = useCallback(() => { setOpen(''); setErr(''); setTick((t) => t + 1); onChanged() }, [onChanged])
  const act = (fn) => { setErr(''); return fn().then(saved).catch((e) => setErr(hrError(e))) }
  const view = (id) => {
    const tab = window.open('', '_blank')
    getRecordFile(id).then((r) => { if (tab) { tab.opener = null; tab.location = r.url } }).catch((e) => { tab?.close(); setErr(hrError(e)) })
  }

  const back = <button type="button" style={{ ...btnG, minHeight: 36, alignSelf: 'start', justifySelf: 'start' }} onClick={onBack}><ArrowLeft size={15} />All staff</button>
  if (!p) return <>{back}<ErrorBox>{err}</ErrorBox>{!err && <div style={{ color: ds.gray }}><Loading icon="hr" text="Getting this profile…" /></div>}</>

  const [words, tone] = standing(p)
  const working = p.status === 'active'
  const kin = (n, ph) => [n, ph].filter(Boolean).join(' · ')
  const branch = (id) => setup.properties.find((x) => x.id === id)?.name
  const small = { ...btnG, minHeight: 36 }
  const link = (label, kind) => <button type="button" style={{ ...btnG, minHeight: 30, padding: '0 10px', fontSize: 13 }} onClick={() => setOpen(kind)}><Plus size={14} />{label}</button>
  const cross = (id, label) => <button type="button" aria-label={`Remove ${label}`} style={{ border: 0, background: 'transparent', cursor: 'pointer', color: ds.gray, padding: 4 }} onClick={() => { if (window.confirm(`Remove “${label}”?`)) act(() => removeRecord(id)) }}><X size={15} /></button>
  const removable = p.login === 'none' && !p.notes.length && !p.items.length && !p.documents.length

  return (
    <>
      {back}
      <ErrorBox>{err}</ErrorBox>
      <div style={{ ...card, display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap' }}>
        <Face name={p.full_name} size={56} />
        <div style={{ flex: 1, minWidth: 200 }}>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}><h1 style={{ margin: 0, fontSize: 21 }}>{p.full_name}</h1>{(!working || p.leaving_on) && <Tag tone={tone}>{words}</Tag>}</div>
          <div style={{ fontSize: 13.5, color: ds.gray }}>{[p.job_title || p.role_name, p.department, p.start_date && `since ${day(p.start_date)}`, p.phone].filter(Boolean).join(' · ') || 'No details yet'}</div>
        </div>
        {p.phone && <a href={`tel:${p.phone.replace(/\s/g, '')}`} style={{ ...small, textDecoration: 'none' }}><Phone size={15} />Call</a>}
        <button type="button" style={small} onClick={() => setOpen('edit')}><Pencil size={15} />Edit</button>
        {setup.me.add_login && p.login === 'none' && working && <button type="button" style={small} onClick={() => setOpen('login')}>Give login</button>}
        {working && p.leaving_on && <button type="button" style={small} onClick={() => act(() => reactivateStaff(p.id))}>Cancel leaving date</button>}
        {working && !p.is_me && <button type="button" style={{ ...btnDanger, minHeight: 36 }} onClick={() => setOpen('leave')}>Deactivate</button>}
        {!working && <button type="button" style={{ ...btnP, minHeight: 36 }} onClick={() => act(() => reactivateStaff(p.id))}>{p.status === 'left' ? 'Rehire' : 'Bring back'}</button>}
        {removable && !p.is_me && <button type="button" style={small} onClick={() => { if (window.confirm(`Remove ${p.full_name}? Only do this if they were added by mistake.`)) removeStaff(p.id).then(() => { onChanged(); onBack() }).catch((e) => setErr(hrError(e))) }}>Added by mistake</button>}
      </div>
      {p.status === 'suspended' && <div style={{ background: '#FFF8EC', border: '1px solid #F5DFB3', borderRadius: 10, padding: '10px 14px', fontSize: 14 }}>Suspended since {day(p.status_from)}{p.back_on ? `, back on ${day(p.back_on)}` : ''}.{p.status_note ? ` ${p.status_note}` : ''}</div>}

      <div style={{ display: 'grid', gap: 14, gridTemplateColumns: isMobile ? 'minmax(0,1fr)' : 'repeat(2, minmax(0,1fr))', alignItems: 'start' }}>
        <div style={{ display: 'grid', gap: 14, minWidth: 0 }}>
          <Section title="Details" hint="Only HR and managers see this">
            <Fact label="Opsra login" value={p.login === 'none' ? 'No login' : `${loginText(p.login)} · ${p.role_name || ''}`} />
            {p.email && <Fact label="Signs in with" value={p.email} />}
            <Fact label="Works as" value={TYPES.find(([v]) => v === p.employment_type)?.[1]} />
            {p.team && <Fact label="Team" value={p.team} />}
            {setup.properties.length > 0 && <Fact label="Main branch" value={branch(p.property_id)} />}
            {(p.other_property_ids || []).length > 0 && <Fact label="Can also work at" value={p.other_property_ids.map(branch).filter(Boolean).join(', ')} />}
            <Fact label="Date of birth" value={day(p.date_of_birth)} />
            <Fact label="Home address" value={p.home_address} />
            <Fact label="Next of kin" value={kin(p.next_of_kin_name, p.next_of_kin_phone)} />
            <Fact label="Guarantor" value={kin(p.guarantor_name, p.guarantor_phone)} />
          </Section>
          <Section title="Documents" action={link('Add', 'document')}>
            {p.documents.map((d) => (
              <Row key={d.id}>
                <span style={{ minWidth: 0 }}><b>{d.title}</b>{d.expires_on && <span style={{ display: 'block', fontSize: 12.5, color: d.expires_on < setup.today ? '#B42318' : ds.gray }}>{d.expires_on < setup.today ? 'Ended' : 'Ends'} {day(d.expires_on)}</span>}</span>
                <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>{d.has_file && <button type="button" style={{ ...btnG, minHeight: 30, fontSize: 13 }} onClick={() => view(d.id)}>Open</button>}{cross(d.id, d.title)}</span>
              </Row>
            ))}
            {!p.documents.length && <Empty>No documents yet.</Empty>}
          </Section>
        </div>
        <div style={{ display: 'grid', gap: 14, minWidth: 0 }}>
          {time && working && time.shifts.some((s) => s.cell || s.leave) && (
            <Section title="Coming shifts">
              {time.shifts.map((s) => { const [name, hours] = box(s.cell, s.leave); return <Row key={s.day}><b>{dayLong(s.day)}</b><span style={{ color: ds.gray, textAlign: 'right' }}>{[name || 'Not set', hours].filter(Boolean).join(' · ')}</span></Row> })}
            </Section>
          )}
          {time && (
            <Section title="Time off">
              {time.attendance && <Row><span style={{ color: ds.gray }}>Late or absent, last 30 days</span><b>{time.attendance.late} late · {time.attendance.absent} absent</b></Row>}
              {time.balances.map((b) => <Row key={b.type_id}><b>{b.name}</b><span style={{ color: ds.gray }}>{b.left === null ? `${b.used} taken this year` : `${b.left} of ${b.allowed} days left`}</span></Row>)}
              {time.requests.map((r) => <Row key={r.id}><span><b>{requestTitle(r)}</b><span style={{ display: 'block', fontSize: 12.5, color: ds.gray }}>{requestSub(r)}</span></span><Tag tone={STATUS[r.status][1]}>{STATUS[r.status][0]}</Tag></Row>)}
            </Section>
          )}
          {time?.owes > 0 && (
            <Section title="Salary advance">
              <Row><span style={{ color: ds.gray }}>Still to pay back</span><b style={{ color: OWED }}>{nairaShort(time.owes)}</b></Row>
              {(p.status === 'left' || p.leaving_on) && <Row><span style={{ color: OWED, fontWeight: 700 }}>This person is leaving and still owes. Settle it under Advances.</span></Row>}
            </Section>
          )}
          <Section title="Items issued" action={link('Add', 'item')}>
            {p.items.map((i) => (
              <Row key={i.id}>
                <span style={{ minWidth: 0 }}><b>{i.title}</b><span style={{ display: 'block', fontSize: 12.5, color: ds.gray }}>Given {day(i.on_date)}{i.returned_on ? ` · returned ${day(i.returned_on)}` : ''}</span></span>
                <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>{!i.returned_on && <button type="button" style={{ ...btnG, minHeight: 30, fontSize: 13 }} onClick={() => act(() => returnItem(i.id))}>Returned</button>}{cross(i.id, i.title)}</span>
              </Row>
            ))}
            {!p.items.length && <Empty>Nothing issued: uniform, keys, phone and so on.</Empty>}
          </Section>
          <Section title="Notes on file" action={link('Add', 'note')}>
            {p.notes.map((n) => (
              <Row key={n.id}>
                <span style={{ minWidth: 0 }}><b>{n.title}</b><span style={{ display: 'block', fontSize: 12.5, color: ds.gray }}>{day(n.on_date)}{n.by ? ` · ${n.by}` : ''}</span></span>
                <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}><Tag tone={NOTE_TONE[n.category]}>{NOTE_TYPES.find(([v]) => v === n.category)?.[1] || 'Note'}</Tag>{cross(n.id, n.title)}</span>
              </Row>
            ))}
            {!p.notes.length && <Empty>No notes yet.</Empty>}
          </Section>
          {p.holds.length > 0 && (
            <Section title="What they look after in Opsra">
              {p.holds.map((h) => <Row key={h.key}><b>{h.title}</b><span style={{ color: ds.gray, textAlign: 'right' }}>{h.sub}</span></Row>)}
            </Section>
          )}
          {p.history.length > 0 && (
            <Section title="History">
              {p.history.map((h) => <Row key={h.id}><span>{h.title}</span><span style={{ color: ds.gray, whiteSpace: 'nowrap' }}>{day(h.on_date)}</span></Row>)}
            </Section>
          )}
        </div>
      </div>

      {(open === 'edit' || open === 'login') && <StaffForm setup={setup} person={p} loginOnly={open === 'login'} onClose={() => setOpen('')} onSaved={saved} />}
      {open === 'leave' && <LeaveForm setup={setup} person={p} onClose={() => setOpen('')} onSaved={saved} />}
      {KINDS[open] && <RecordForm staffId={p.id} kind={open} onClose={() => setOpen('')} onSaved={saved} />}
    </>
  )
}

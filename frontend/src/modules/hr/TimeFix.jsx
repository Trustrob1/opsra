/** HR-4 — fixing a missed clock-in or clock-out: staff ask, their head or HR answers. */
import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, Pencil } from 'lucide-react'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { card, inp, btnP, btnG, disabled } from '../invoices/invoiceUi'
import { Panel, Field, ErrorBox } from '../accounts/accountsUi'
import { getMyTimeFixes, askTimeFix, getTimeFixes, decideTimeFix, hrError } from '../../services/hr.service'
import { shortTime, dayLong, two } from './hrLogic'
import { Tag, Face, Section, Row } from './hrUi'

const has = (a, b) => (a || b ? `Clocked in ${shortTime(a)} · ${b ? `out ${shortTime(b)}` : 'no clock out'}` : 'Nothing for that day')
const soft = { background: '#F6F7FA', borderRadius: 10, padding: '10px 12px', fontSize: 13.5 }

function AskPanel({ data, start, onClose, onSaved }) {
  const isMobile = useIsMobile()
  const filled = (day) => { const x = data.days.find((d) => d.day === day); return { day, time_in: x?.in || '', time_out: x?.out || '' } }
  const [f, setF] = useState(() => ({ ...filled(start || data.days[1]?.day || data.days[0].day), reason: '' }))
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const record = data.days.find((d) => d.day === f.day)
  const off = busy || !f.time_in || !f.reason.trim()
  const send = () => {
    setBusy(true); setErr('')
    askTimeFix({ day: f.day, time_in: f.time_in, time_out: f.time_out || null, reason: f.reason.trim() }).then(onSaved)
      .catch((e) => { setErr(hrError(e)); setBusy(false) })
  }
  return (
    <Panel isMobile={isMobile} onClose={onClose} title="Fix a time"
      footer={<button type="button" disabled={off} style={disabled({ ...btnP, flex: 1, minHeight: 48 }, off)} onClick={send}>{busy ? 'Sending…' : 'Send to my head'}</button>}>
      <ErrorBox>{err}</ErrorBox>
      <Field label="Which day?">
        <select style={inp} value={f.day} onChange={(e) => setF({ ...filled(e.target.value), reason: f.reason })}>
          {data.days.map((d, i) => <option key={d.day} value={d.day}>{dayLong(d.day)}{i === 0 ? ' (today)' : i === 1 ? ' (yesterday)' : ''}</option>)}
        </select>
      </Field>
      <div style={soft}><span style={{ color: ds.gray, display: 'block', fontSize: 12.5, fontWeight: 700 }}>What Opsra has</span>{has(record?.in, record?.out)}</div>
      <div style={two(false)}>
        <Field label="Clocked in"><input type="time" style={inp} value={f.time_in} onChange={(e) => setF({ ...f, time_in: e.target.value })} /></Field>
        <Field label="Clocked out"><input type="time" style={inp} value={f.time_out} onChange={(e) => setF({ ...f, time_out: e.target.value })} /></Field>
      </div>
      <Field label="What happened?"><textarea style={{ ...inp, minHeight: 76, resize: 'vertical' }} maxLength={150} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>
      <div style={{ fontSize: 12.5, color: ds.gray }}>Your head of department checks this. You can fix days in the last 14 days.</div>
    </Panel>
  )
}

/** On My work: the warning, what I have asked, and the way in. */
export function MyTimeFixes() {
  const [data, setData] = useState(null)
  const [ask, setAsk] = useState(null)      // day to start on, or ''
  const [tick, setTick] = useState(0)
  useEffect(() => {
    let live = true
    getMyTimeFixes().then((r) => { if (live) setData(r) }).catch(() => { /* the rest of My work still shows */ })
    return () => { live = false }
  }, [tick])
  const close = useCallback(() => setAsk(null), [])
  const saved = useCallback(() => { setAsk(null); setTick((t) => t + 1) }, [])
  if (!data?.staff) return null
  const waiting = data.items.filter((x) => x.status === 'waiting')
  const last = data.items.find((x) => x.status !== 'waiting')
  const problem = data.problems[0]
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      {problem && (
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', background: '#FFF3E0', color: '#8A5200', borderRadius: 12, padding: '10px 14px', fontSize: 14, fontWeight: 700 }}>
          <AlertTriangle size={17} style={{ flex: 'none' }} />
          <span style={{ flex: '1 1 160px' }}>{problem.kind === 'no_out' ? 'No clock out' : 'No clock in'} on {dayLong(problem.day)}</span>
          <button type="button" style={{ ...btnG, minHeight: 36 }} onClick={() => setAsk(problem.day)}>Fix it</button>
        </div>
      )}
      {waiting.map((x) => <div key={x.id} style={{ ...card, padding: '9px 14px', fontSize: 13.5, display: 'flex', gap: 10, justifyContent: 'space-between', alignItems: 'center' }}><span>Time fix for {dayLong(x.day)}</span><Tag tone="warn">Waiting</Tag></div>)}
      <div style={{ display: 'flex', gap: 10, justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', fontSize: 12.5, color: ds.gray }}>
        <span>{last ? `Your time fix for ${dayLong(last.day)} was ${last.status}${last.decided_name ? ` by ${last.decided_name}` : ''}.` : ''}</span>
        <button type="button" style={{ border: 0, background: 'transparent', color: ds.tealDark, fontWeight: 700, fontFamily: ds.fontDm, fontSize: 13, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6, minHeight: 36 }} onClick={() => setAsk('')}><Pencil size={14} />Fix a time</button>
      </div>
      {ask !== null && <AskPanel data={data} start={ask} onClose={close} onSaved={saved} />}
    </div>
  )
}

function useWaiting(tick) {
  const [rows, setRows] = useState(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    let live = true
    getTimeFixes().then((r) => { if (live) setRows(r) }).catch((e) => { if (live) setErr(hrError(e, 'Could not load the time fixes.')) })
    return () => { live = false }
  }, [tick])
  return [rows, err]
}

function Answer({ row, position, onClose, onAnswered }) {
  const isMobile = useIsMobile()
  const [f, setF] = useState({ time_in: row.time_in, time_out: row.time_out || '', note: '' })
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const send = (approve) => {
    setBusy(true); setErr('')
    decideTimeFix(row.id, approve ? { approve, time_in: f.time_in, time_out: f.time_out || null, note: f.note || null } : { approve, note: f.note || null })
      .then(onAnswered).catch((e) => { setErr(hrError(e)); setBusy(false) })
  }
  const off = busy || !f.time_in
  return (
    <Panel isMobile={isMobile} onClose={onClose} title={`Time fix ${position}`}
      footer={<>
        <button type="button" disabled={busy} style={disabled({ ...btnG, flex: 1, minHeight: 46, color: '#B42318' }, busy)} onClick={() => send(false)}>Decline</button>
        <button type="button" disabled={off} style={disabled({ ...btnP, flex: 1, minHeight: 46 }, off)} onClick={() => send(true)}>Approve</button>
      </>}>
      <ErrorBox>{err}</ErrorBox>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}><Face name={row.name} /><span><b style={{ display: 'block' }}>{row.name}</b><span style={{ fontSize: 12.5, color: ds.gray }}>{[row.job_title, dayLong(row.day)].filter(Boolean).join(' · ')}</span></span></div>
      <div style={soft}><span style={{ color: ds.gray, display: 'block', fontSize: 12.5, fontWeight: 700 }}>What Opsra has</span>{has(row.was_in, row.was_out)}</div>
      <div style={soft}><span style={{ color: ds.gray, display: 'block', fontSize: 12.5, fontWeight: 700 }}>{String(row.name).split(' ')[0]} asks for</span>{has(row.time_in, row.time_out)}<span style={{ display: 'block', marginTop: 4 }}>“{row.reason}”</span></div>
      <div style={two(false)}>
        <Field label="Clocked in"><input type="time" style={inp} value={f.time_in} onChange={(e) => setF({ ...f, time_in: e.target.value })} /></Field>
        <Field label="Clocked out"><input type="time" style={inp} value={f.time_out} onChange={(e) => setF({ ...f, time_out: e.target.value })} /></Field>
      </div>
      <Field label="Note to them (optional)"><input style={inp} maxLength={200} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
      <div style={{ fontSize: 12.5, color: ds.gray }}>You can change the time before approving. The record shows who asked and who approved.</div>
    </Panel>
  )
}

/** One request at a time, then the next. `first` is the one that was tapped. */
export function FixReview({ first, onClose, onDone }) {
  const [tick, setTick] = useState(0)
  const [rows, err] = useWaiting(tick)
  const [done, setDone] = useState(0)
  const close = useCallback(() => onClose(), [onClose])
  const isMobile = useIsMobile()
  if (!rows?.length) {
    return <Panel isMobile={isMobile} onClose={close} title="Time fixes"><ErrorBox>{err}</ErrorBox><div style={{ color: ds.gray }}>{rows ? 'Nothing is waiting.' : 'Loading…'}</div></Panel>
  }
  const row = rows.find((r) => r.id === first) || rows[0]
  const answered = () => { onDone(); if (rows.length === 1) onClose(); else { setDone(done + 1); setTick(tick + 1) } }
  return <Answer key={row.id} row={row} position={`${done + 1} of ${done + rows.length}`} onClose={close} onAnswered={answered} />
}

/** Attendance on a computer: a line that opens the review. */
export function FixBanner({ onDone }) {
  const [tick, setTick] = useState(0)
  const [rows] = useWaiting(tick)
  const [open, setOpen] = useState(false)
  const close = useCallback(() => { setOpen(false); setTick((t) => t + 1) }, [])
  const done = useCallback(() => { onDone(); setTick((t) => t + 1) }, [onDone])
  if (!rows?.length && !open) return null
  return (
    <>
      {!!rows?.length && (
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', background: '#FFF3E0', color: '#8A5200', borderRadius: 10, padding: '8px 12px', fontSize: 13.5, fontWeight: 700 }}>
          <AlertTriangle size={16} /><span style={{ flex: 1 }}>{rows.length} time fix{rows.length === 1 ? ' is' : 'es are'} waiting for you</span>
          <button type="button" style={{ ...btnG, minHeight: 34 }} onClick={() => setOpen(true)}>Review</button>
        </div>
      )}
      {open && <FixReview onClose={close} onDone={done} />}
    </>
  )
}

/** Today on a phone: answer straight from the list. */
export function FixList({ onDone }) {
  const [tick, setTick] = useState(0)
  const [rows, err] = useWaiting(tick)
  const [busy, setBusy] = useState('')
  const [fail, setFail] = useState('')
  if (!rows?.length) return <ErrorBox>{err}</ErrorBox>
  const send = (id, approve) => {
    setBusy(id); setFail('')
    decideTimeFix(id, { approve }).then(() => { setTick(tick + 1); onDone() }).catch((e) => setFail(hrError(e))).finally(() => setBusy(''))
  }
  return (
    <Section title={`Time fixes · ${rows.length}`}>
      <ErrorBox>{fail}</ErrorBox>
      {rows.map((r) => (
        <Row key={r.id} wrap>
          <span style={{ flex: '1 1 100%', minWidth: 0 }}><b>{r.name}</b> <span style={{ color: ds.gray }}>· {dayLong(r.day)}</span>
            <span style={{ display: 'block', fontSize: 12.5, color: ds.gray }}>Now: {has(r.was_in, r.was_out)}</span>
            <span style={{ display: 'block', fontSize: 13 }}>Asks: {has(r.time_in, r.time_out)}</span>
            <span style={{ display: 'block', fontSize: 12.5 }}>“{r.reason}”</span></span>
          <button type="button" disabled={busy === r.id} style={disabled({ ...btnG, flex: 1, color: '#B42318' }, busy === r.id)} onClick={() => send(r.id, false)}>Decline</button>
          <button type="button" disabled={busy === r.id} style={disabled({ ...btnP, flex: 1 }, busy === r.id)} onClick={() => send(r.id, true)}>Approve</button>
        </Row>
      ))}
    </Section>
  )
}

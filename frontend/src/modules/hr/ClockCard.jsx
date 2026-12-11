/** HR-3 — on My work: clock in with the code, receive the handover, clock out and hand over. */
import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, Clock, Delete, Plus } from 'lucide-react'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { card, inp, btnP, btnG, disabled } from '../invoices/invoiceUi'
import { Panel, Field, ErrorBox } from '../accounts/accountsUi'
import { getMyClock, clockIn, clockOut, receiveHandover, addIssue, doneIssue, hrError } from '../../services/hr.service'
import { clock, shortTime, dayLong, boxHours } from './hrLogic'
import { Section, Row } from './hrUi'

const GREEN = '#146C3B'
const amber = { background: '#FFF3E0', color: '#8A5200', borderRadius: 10, padding: '9px 12px', fontSize: 13.5, fontWeight: 600 }

export function Issue({ issue, onDone }) {
  return (
    <Row>
      <span style={{ display: 'flex', gap: 9, alignItems: 'flex-start', minWidth: 0 }}><AlertTriangle size={16} color="#9A4D00" style={{ flex: 'none', marginTop: 2 }} />
        <span style={{ minWidth: 0 }}><b>{issue.title}</b><span style={{ display: 'block', fontSize: 12.5, color: ds.gray }}>{[issue.detail, issue.since && `since ${dayLong(issue.since)}`, issue.added_name].filter(Boolean).join(' · ')}</span></span></span>
      {onDone && <button type="button" style={{ ...btnG, minHeight: 34, flex: 'none' }} onClick={() => onDone(issue.id)}>Done</button>}
    </Row>
  )
}

function CodeBoxes({ value, onChange }) {
  const press = (k) => onChange(k === 'x' ? value.slice(0, -1) : (value + k).slice(0, 4))
  return (
    <>
      <input aria-label="Today’s code" inputMode="numeric" autoComplete="off" value={value} onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 4))}
        style={{ ...inp, textAlign: 'center', fontSize: 30, fontWeight: 800, letterSpacing: 14, minHeight: 64 }} />
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0,1fr))', gap: 8 }}>
        {['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'x'].map((k) => (k
          ? <button key={k} type="button" aria-label={k === 'x' ? 'Delete' : k} onClick={() => press(k)} style={{ minHeight: 52, border: `1px solid ${ds.border}`, borderRadius: 12, background: '#fff', fontFamily: ds.fontDm, fontSize: 21, fontWeight: 800, color: ds.dark, cursor: 'pointer' }}>{k === 'x' ? <Delete size={20} /> : k}</button>
          : <span key="blank" />))}
      </div>
    </>
  )
}

function InPanel({ data, onClose, onDone }) {
  const isMobile = useIsMobile()
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const off = busy || (data.code_in && code.length < 4)
  const go = () => { setBusy(true); setErr(''); clockIn(code).then(onDone).catch((e) => { setErr(hrError(e)); setCode(''); setBusy(false) }) }
  return (
    <Panel isMobile={isMobile} onClose={onClose} title="Clock in"
      footer={<button type="button" disabled={off} style={disabled({ ...btnP, flex: 1, minHeight: 48 }, off)} onClick={go}>{busy ? 'Clocking in…' : 'Clock in'}</button>}>
      <ErrorBox>{err}</ErrorBox>
      {data.code_in ? <>
        <b style={{ textAlign: 'center', fontSize: 15 }}>Type the code shown at work</b>
        <CodeBoxes value={code} onChange={setCode} />
        <div style={{ textAlign: 'center', fontSize: 13, color: ds.gray }}>Can’t see it? Ask your head of department to mark you in.</div>
      </> : <div style={{ fontSize: 14 }}>Tap Clock in to record that you are at work now.</div>}
    </Panel>
  )
}

function ReceivePanel({ data, onClose, onDone }) {
  const isMobile = useIsMobile()
  const h = data.handover
  const [wrong, setWrong] = useState(false)
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const send = (text) => { setBusy(true); setErr(''); receiveHandover(h.id, text).then(onDone).catch((e) => { setErr(hrError(e)); setBusy(false) }) }
  return (
    <Panel isMobile={isMobile} onClose={onClose} title="Handover"
      footer={wrong
        ? <><button type="button" style={{ ...btnG, flex: 1 }} onClick={() => setWrong(false)}>Back</button>
          <button type="button" disabled={busy || !problem.trim()} style={disabled({ ...btnP, flex: 2 }, busy || !problem.trim())} onClick={() => send(problem.trim())}>Send and receive</button></>
        : <><button type="button" style={{ ...btnG, flex: 1 }} onClick={() => setWrong(true)}>Something is wrong</button>
          <button type="button" disabled={busy} style={disabled({ ...btnP, flex: 1 }, busy)} onClick={() => send('')}>I have received it</button></>}>
      <ErrorBox>{err}</ErrorBox>
      {h.notes.map((n, i) => (
        <div key={i} style={{ fontSize: 14 }}>{n.text ? `“${n.text}”` : 'No note left.'}<div style={{ fontSize: 12.5, color: ds.gray }}>{n.name} · {shortTime(n.at)}</div></div>
      ))}
      {data.issues.length > 0 && <Section title="Still open">{data.issues.map((i) => <Issue key={i.id} issue={i} />)}</Section>}
      {h.ticks.length > 0 && (
        <Section title="Check these together">
          {h.ticks.map((t) => (
            <Row key={t.id}><span><b>{t.label}</b>{t.hint && <span style={{ display: 'block', fontSize: 12.5, color: ds.gray }}>{t.hint}</span>}</span>
              <span style={{ fontWeight: 700, fontSize: 13, color: t.done ? GREEN : '#9A4D00', flex: 'none' }}>{t.done ? 'Ticked' : 'Not ticked'}</span></Row>
          ))}
        </Section>
      )}
      {wrong && <Field label="What is wrong?"><input style={inp} maxLength={300} value={problem} onChange={(e) => setProblem(e.target.value)} /></Field>}
    </Panel>
  )
}

function OutPanel({ data, onClose, onDone, onIssue }) {
  const isMobile = useIsMobile()
  const [code, setCode] = useState('')
  const [ticks, setTicks] = useState([])
  const [note, setNote] = useState('')
  const [added, setAdded] = useState([])
  const [title, setTitle] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const hand = data.handover_on
  const add = () => { if (title.trim()) { setAdded((a) => [...a, { title: title.trim() }]); setTitle('') } }
  const go = () => {
    setBusy(true); setErr('')
    const issues = title.trim() ? [...added, { title: title.trim() }] : added
    clockOut({ code: code || null, note: note.trim() || null, ticks: hand ? ticks : [], issues: hand ? issues : [] })
      .then(onDone).catch((e) => { setErr(hrError(e)); setBusy(false) })
  }
  const off = busy || (data.code_out && code.length < 4)
  return (
    <Panel isMobile={isMobile} onClose={onClose} title={hand ? 'Hand over and clock out' : 'Clock out'}
      footer={<button type="button" disabled={off} style={disabled({ ...btnP, flex: 1, minHeight: 48 }, off)} onClick={go}>{busy ? 'Clocking out…' : 'Clock out'}</button>}>
      <ErrorBox>{err}</ErrorBox>
      {hand && <>
        {data.items.length > 0 && (
          <Section title={`Checklist · ${data.department.name}`}>
            {data.items.map((i) => (
              <label key={i.id} style={{ display: 'flex', gap: 12, alignItems: 'center', padding: '9px 16px', borderBottom: '1px solid #EEF0F4', minHeight: 36, cursor: 'pointer' }}>
                <input type="checkbox" style={{ width: 20, height: 20, flex: 'none' }} checked={ticks.includes(i.id)} onChange={(e) => setTicks((t) => (e.target.checked ? [...t, i.id] : t.filter((x) => x !== i.id)))} />
                <span style={{ fontSize: 13.5 }}><b>{i.label}</b>{i.hint && <span style={{ display: 'block', fontSize: 12.5, color: ds.gray }}>{i.hint}</span>}</span>
              </label>
            ))}
          </Section>
        )}
        {(data.issues.length > 0 || added.length > 0) && (
          <Section title="Still open">
            {data.issues.map((i) => <Issue key={i.id} issue={i} onDone={onIssue} />)}
            {added.map((i, n) => <Row key={n}><b>{i.title}</b><button type="button" style={{ ...btnG, minHeight: 34 }} onClick={() => setAdded((a) => a.filter((_, x) => x !== n))}>Remove</button></Row>)}
          </Section>
        )}
        <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
          <div style={{ flex: 1 }}><Field label="Add an issue"><input style={inp} maxLength={120} value={title} placeholder="Fridge not cooling" onChange={(e) => setTitle(e.target.value)} /></Field></div>
          <button type="button" style={btnG} onClick={add} aria-label="Add this issue"><Plus size={16} /></button>
        </div>
        <Field label="Note for the next shift"><textarea style={{ ...inp, minHeight: 72 }} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      </>}
      {data.code_out && <><b style={{ textAlign: 'center' }}>Type the code shown at work</b><CodeBoxes value={code} onChange={setCode} /></>}
    </Panel>
  )
}

export default function ClockCard({ onChanged }) {
  const isMobile = useIsMobile()
  const [data, setData] = useState(null)
  const [open, setOpen] = useState('')
  const [issue, setIssue] = useState(null)
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  const load = useCallback(() => getMyClock().then((r) => { setData(r); return r }).catch((e) => setErr(hrError(e, 'Could not load your clock.'))), [])
  useEffect(() => { load() }, [load])
  if (!data) return <ErrorBox>{err}</ErrorBox>
  if (!data.staff) return null

  const done = () => { setOpen(''); setMsg(''); load(); onChanged?.() }
  const cameIn = (r) => {
    setMsg(`You are clocked in at ${shortTime(r.clock_in)}.${r.late_min ? ` That is ${r.late_min} minutes after your shift started.` : ''}`)
    load().then((fresh) => setOpen(fresh?.handover ? 'receive' : ''))
    onChanged?.()
  }
  const finish = (id) => { setErr(''); doneIssue(id).then(load).catch((e) => setErr(hrError(e))) }
  const saveIssue = () => {
    if (!issue.trim()) return
    addIssue({ title: issue.trim() }).then(() => { setIssue(null); load() }).catch((e) => setErr(hrError(e)))
  }
  const s = data.shift
  const isIn = data.state === 'in'
  const where = s ? `${s.name} shift · ${boxHours(s)}${s.area ? ` · ${s.area}` : ''}` : 'You are not rostered right now'
  const hero = data.state === 'done'
    ? [`${shortTime(data.clock_in)} – ${shortTime(data.clock_out)}`, 'You have clocked out for today']
    : isIn ? [`In since ${shortTime(data.clock_in)}`, s ? `${s.name} shift ends ${clock(s.end2 || s.end)}${s.area ? ` · ${s.area}` : ''}` : where]
      : [s ? `${s.name} shift` : 'Not rostered', where]
  const waiting = data.handover
  const color = isIn ? GREEN : ds.teal

  return (
    <div style={{ display: 'grid', gap: 14, gridTemplateColumns: 'minmax(0,1fr)' }}>
      <ErrorBox>{err}</ErrorBox>
      {msg && <div role="status" style={{ background: ds.mint, color: ds.tealDark, borderRadius: 10, padding: '9px 12px', fontSize: 13.5, fontWeight: 600 }}>{msg}</div>}
      <div style={{ background: color, color: '#fff', borderRadius: 16, padding: 16, display: 'flex', flexWrap: 'wrap', gap: 14, alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 13, fontWeight: 700, opacity: 0.9 }}>{dayLong(data.now)}{data.late_min ? ` · late ${data.late_min} min` : ''}</div>
          <div style={{ fontSize: 24, fontWeight: 800 }}>{hero[0]}</div>
          <div style={{ fontSize: 14 }}>{hero[1]}</div>
        </div>
        {data.state !== 'done' && (
          <button type="button" onClick={() => { setMsg(''); setOpen(isIn ? 'out' : 'in') }}
            style={{ minHeight: 54, minWidth: isMobile ? '100%' : 200, border: 0, borderRadius: 12, background: '#fff', color, fontFamily: ds.fontDm, fontSize: 17, fontWeight: 800, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
            <Clock size={20} />{isIn ? 'Clock out' : 'Clock in'}
          </button>
        )}
      </div>

      {waiting && (
        <div style={{ ...card, display: 'flex', gap: 10, alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <span><b>{waiting.notes.map((n) => n.name).join(', ')} left a handover</b>
            <span style={{ display: 'block', fontSize: 13, color: ds.gray }}>{data.issues.length} open issue{data.issues.length === 1 ? '' : 's'}</span></span>
          {isIn ? <button type="button" style={btnP} onClick={() => setOpen('receive')}>Read handover</button>
            : <span style={{ fontSize: 13, color: ds.gray, fontWeight: 600 }}>Read after clock in</span>}
        </div>
      )}
      {isIn && data.handover_on && (
        <Section title="For the next shift" action={<button type="button" style={{ ...btnG, minHeight: 34 }} onClick={() => setIssue('')}><Plus size={15} />Add</button>}>
          {data.issues.map((i) => <Issue key={i.id} issue={i} onDone={finish} />)}
          {!data.issues.length && issue === null && <div style={{ padding: '12px 16px', fontSize: 13.5, color: ds.gray }}>Nothing is open.</div>}
          {issue !== null && (
            <div style={{ display: 'flex', gap: 8, padding: 12 }}>
              <input style={{ ...inp, flex: 1, minWidth: 0 }} aria-label="New issue" autoFocus maxLength={120} value={issue} placeholder="What should they know?" onChange={(e) => setIssue(e.target.value)} />
              <button type="button" style={btnP} onClick={saveIssue}>Save</button>
            </div>
          )}
        </Section>
      )}
      {data.month.worked > 0 && <div style={{ fontSize: 13, color: ds.gray }}>This month: {data.month.worked} shift{data.month.worked === 1 ? '' : 's'} worked{data.month.late ? `, late ${data.month.late} time${data.month.late === 1 ? '' : 's'}` : ''}.</div>}
      {data.late_min > 0 && data.state === 'ready' && <div style={amber}>Your shift started {data.late_min} minutes ago.</div>}

      {open === 'in' && <InPanel data={data} onClose={() => setOpen('')} onDone={(r) => { setOpen(''); cameIn(r) }} />}
      {open === 'receive' && data.handover && <ReceivePanel data={data} onClose={() => setOpen('')} onDone={done} />}
      {open === 'out' && <OutPanel data={data} onClose={() => setOpen('')} onDone={done} onIssue={finish} />}
    </div>
  )
}

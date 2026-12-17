/** HR-3 — the month's attendance: one line per person, opened to see the days. */
import Loading from '../../components/Loading'
import { useCallback, useEffect, useState } from 'react'
import { ChevronDown, ChevronLeft, ChevronRight, Download, Search, SlidersHorizontal } from 'lucide-react'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { card, inp, btnP, btnG, disabled } from '../invoices/invoiceUi'
import { Panel, Field, ErrorBox, Pager, Chips } from '../accounts/accountsUi'
import { getAttendance, getPersonMonth, exportAttendance, saveAttendanceRules, hrError } from '../../services/hr.service'
import { addMonths, monthName, dayLong, shortTime, clock, two } from './hrLogic'
import { Face, Empty, Row } from './hrUi'
import MarkPanel from './MarkPanel'
import { FixBanner } from './TimeFix'

const PAGE = 25
const DAYS = 5
const COLS = 'minmax(170px,2fr) repeat(5, minmax(70px,1fr))'

const worked = (p) => [p.rostered ? `${p.worked} of ${p.rostered}` : null, p.extra ? `${p.extra} extra` : null].filter(Boolean).join(' + ') || '—'
const num = (v) => <b style={{ color: v ? '#9A4D00' : ds.gray, textAlign: 'center' }}>{v}</b>
const note = (d) => [d.absent && 'Absent', d.late_min ? `Late ${d.late_min} min` : null, d.no_out && 'No clock out', d.marked].filter(Boolean).join(' · ')

function Days({ person, month, tick, onEdit }) {
  const [days, setDays] = useState(null)
  const [offset, setOffset] = useState(0)
  const [err, setErr] = useState('')
  useEffect(() => { getPersonMonth(person.id, month).then((r) => setDays(r.days)).catch((e) => setErr(hrError(e))) }, [person.id, month, tick])
  return (
    <div style={{ background: '#F7FAFF', borderBottom: '1px solid #E3EBFA' }}>
      <ErrorBox>{err}</ErrorBox>
      {!days && !err && <Empty><Loading list /></Empty>}
      {days?.slice(offset, offset + DAYS).map((d) => (
        <Row key={d.day}>
          <span style={{ minWidth: 0 }}><b>{dayLong(d.day)}</b>
            <span style={{ display: 'block', fontSize: 12.5, color: ds.gray }}>{[d.shift || 'Not rostered', d.in ? `${shortTime(d.in)} to ${d.out ? shortTime(d.out) : '—'}` : null].filter(Boolean).join(' · ')}</span>
            {note(d) && <span style={{ display: 'block', fontSize: 12.5, color: d.absent || d.late_min || d.no_out ? '#9A4D00' : ds.gray }}>{note(d)}</span>}</span>
          {person.can_mark && <button type="button" style={{ ...btnG, minHeight: 32, flex: 'none' }} onClick={() => onEdit({ staff_id: person.id, name: person.name, day: d.day, time_in: d.in, time_out: d.out })}>{d.in ? 'Edit' : 'Mark in'}</button>}
        </Row>
      ))}
      {days && !days.length && <Empty>Nothing recorded this month.</Empty>}
      {days && days.length > DAYS && <Pager offset={offset} size={DAYS} total={days.length} onPage={setOffset} />}
    </div>
  )
}

function Rules({ rules, onClose, onSaved }) {
  const isMobile = useIsMobile()
  const [f, setF] = useState({ ...rules })
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const save = () => {
    setBusy(true); setErr('')
    saveAttendanceRules({ ...f, late_after_min: Number(f.late_after_min) || 0, code_reset_hour: Number(f.code_reset_hour) })
      .then(onSaved).catch((e) => { setErr(hrError(e)); setBusy(false) })
  }
  const tick = (k, label, sub) => (
    <label style={{ display: 'flex', gap: 10, alignItems: 'center', fontSize: 14 }}>
      <input type="checkbox" checked={!!f[k]} onChange={(e) => setF((x) => ({ ...x, [k]: e.target.checked }))} />
      <span><b>{label}</b>{sub && <span style={{ display: 'block', fontSize: 12.5, color: ds.gray }}>{sub}</span>}</span>
    </label>
  )
  return (
    <Panel isMobile={isMobile} onClose={onClose} title="Attendance rules"
      footer={<><button type="button" style={{ ...btnG, flex: 1 }} onClick={onClose}>Cancel</button>
        <button type="button" disabled={busy} style={disabled({ ...btnP, flex: 2 }, busy)} onClick={save}>{busy ? 'Saving…' : 'Save'}</button></>}>
      <ErrorBox>{err}</ErrorBox>
      <div style={two(isMobile)}>
        <Field label="Late after (minutes)"><input style={inp} type="number" min={0} max={120} value={f.late_after_min} onChange={(e) => setF((x) => ({ ...x, late_after_min: e.target.value }))} /></Field>
        <Field label="New code every day at"><select style={inp} value={f.code_reset_hour} onChange={(e) => setF((x) => ({ ...x, code_reset_hour: e.target.value }))}>{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{clock(`${String(h).padStart(2, '0')}:00`)}</option>)}</select></Field>
      </div>
      {tick('code_for_in', 'Ask for the code to clock in', 'Turn off if staff work away from the business')}
      {tick('code_for_out', 'Also ask for it to clock out')}
      <div style={{ fontSize: 13, color: ds.gray }}>A rostered shift counts as absent when nobody clocked in by the end of it.</div>
    </Panel>
  )
}

export default function AttendanceTab({ team }) {
  const isMobile = useIsMobile()
  const [month, setMonth] = useState(team.today.slice(0, 7))
  const [dept, setDept] = useState('')
  const [typed, setTyped] = useState('')
  const [q, setQ] = useState('')
  const [view, setView] = useState('all')
  const [offset, setOffset] = useState(0)
  const [data, setData] = useState(null)
  const [openId, setOpenId] = useState(null)
  const [mark, setMark] = useState(null)
  const [rules, setRules] = useState(false)
  const [tick, setTick] = useState(0)
  const [err, setErr] = useState('')

  useEffect(() => { const t = setTimeout(() => { setQ(typed); setOffset(0) }, 300); return () => clearTimeout(t) }, [typed])
  useEffect(() => {
    let live = true
    getAttendance({ month, department_id: dept, q, view, limit: PAGE, offset }).then((r) => { if (live) { setData(r); setErr('') } })
      .catch((e) => { if (live) setErr(hrError(e, 'Could not load attendance.')) })
    return () => { live = false }
  }, [month, dept, q, view, offset, tick])
  const again = useCallback(() => { setMark(null); setRules(false); setTick((t) => t + 1) }, [])
  const excel = () => exportAttendance({ month, department_id: dept }).then((blob) => {
    const url = URL.createObjectURL(blob)
    Object.assign(document.createElement('a'), { href: url, download: `attendance-${month}.xlsx` }).click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }).catch(() => setErr('Could not make the Excel file.'))
  const square = { ...btnG, minHeight: 40, padding: '0 10px' }

  return (
    <>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        <div style={{ position: 'relative', flex: isMobile ? '1 1 100%' : '1 1 220px' }}>
          <Search size={16} color={ds.gray} style={{ position: 'absolute', left: 11, top: 13 }} />
          <input style={{ ...inp, paddingLeft: 34 }} aria-label="Search a person" placeholder="Search a person" value={typed} onChange={(e) => setTyped(e.target.value)} />
        </div>
        <select aria-label="Department" style={{ ...inp, width: 'auto', maxWidth: 220, flex: isMobile ? '1 1 100%' : 'none' }} value={dept} onChange={(e) => { setDept(e.target.value); setOffset(0) }}>
          <option value="">All departments</option>
          {team.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flex: isMobile ? '1 1 100%' : 'none' }}>
          <button type="button" aria-label="Month before" style={square} onClick={() => { setMonth((m) => addMonths(m, -1)); setOffset(0); setOpenId(null) }}><ChevronLeft size={16} /></button>
          <b style={{ minWidth: 130, textAlign: 'center', fontSize: 14, flex: isMobile ? 1 : 'none' }}>{monthName(month)}</b>
          <button type="button" aria-label="Month after" style={square} onClick={() => { setMonth((m) => addMonths(m, 1)); setOffset(0); setOpenId(null) }}><ChevronRight size={16} /></button>
        </div>
        <button type="button" style={{ ...square, flex: isMobile ? 1 : 'none' }} onClick={excel}><Download size={15} />Excel</button>
        {data?.manage && <button type="button" style={{ ...square, flex: isMobile ? 1 : 'none' }} onClick={() => setRules(true)}><SlidersHorizontal size={15} />Rules</button>}
      </div>
      <ErrorBox>{err}</ErrorBox>
      <FixBanner onDone={again} />
      {data && !data.counting_from && <div style={{ background: ds.mint, color: ds.tealDark, borderRadius: 10, padding: '9px 12px', fontSize: 13.5, fontWeight: 600 }}>Nobody has clocked in yet. Absences are counted from the day after the first clock-in.</div>}
      <div style={{ ...card, padding: 0, overflow: 'hidden' }}>
        <div style={{ display: 'flex', padding: '8px 14px', borderBottom: `1px solid ${ds.border}` }}>
          <Chips label="Show" options={[['all', 'Everyone'], ['late', 'Late'], ['absent', 'Absent'], ['no_out', 'No clock out']]} counts={data?.counts} value={view} onPick={(v) => { setView(v); setOffset(0) }} />
        </div>
        {!isMobile && data?.items.length > 0 && (
          <div style={{ display: 'grid', gridTemplateColumns: COLS, gap: 8, padding: '8px 16px', fontSize: 12.5, fontWeight: 700, color: ds.gray, background: '#FAFBFC', borderBottom: '1px solid #EEF0F4' }}>
            <div>Person</div>{['Shifts worked', 'Late', 'Absent', 'No clock out', 'Hours'].map((h) => <div key={h} style={{ textAlign: 'center' }}>{h}</div>)}
          </div>
        )}
        {!data && !err && <Empty><Loading list /></Empty>}
        {data?.items.map((p) => {
          const on = openId === p.id
          const who = (
            <span style={{ display: 'flex', gap: 9, alignItems: 'center', minWidth: 0 }}>{on ? <ChevronDown size={15} /> : <ChevronRight size={15} />}<Face name={p.name} size={30} />
              <span style={{ minWidth: 0, textAlign: 'left' }}><b style={{ display: 'block', fontSize: 13.5 }}>{p.name}</b><span style={{ display: 'block', fontSize: 12, color: ds.gray }}>{p.job_title || ''}</span></span></span>
          )
          return (
            <div key={p.id}>
              <button type="button" aria-expanded={on} onClick={() => setOpenId(on ? null : p.id)}
                style={{ width: '100%', display: 'grid', gridTemplateColumns: isMobile ? 'minmax(0,1fr) auto' : COLS, gap: 8, alignItems: 'center', padding: '8px 16px', border: 0, borderBottom: '1px solid #EEF0F4', background: on ? ds.mint : '#fff', cursor: 'pointer', fontFamily: ds.fontDm, color: ds.dark, fontSize: 13.5 }}>
                {who}
                {isMobile ? (
                  <span style={{ textAlign: 'right' }}><b style={{ display: 'block' }}>{worked(p)}</b>
                    <span style={{ fontSize: 12, color: p.late || p.absent || p.no_out ? '#9A4D00' : ds.gray }}>{[p.late && `${p.late} late`, p.absent && `${p.absent} absent`, p.no_out && `${p.no_out} no out`].filter(Boolean).join(', ') || `${p.hours}h`}</span></span>
                ) : <>
                  <b style={{ textAlign: 'center' }}>{worked(p)}</b>{num(p.late)}{num(p.absent)}{num(p.no_out)}<span style={{ textAlign: 'center' }}>{p.hours}h</span>
                </>}
              </button>
              {on && <Days person={p} month={month} tick={tick} onEdit={setMark} />}
            </div>
          )
        })}
        {data && !data.items.length && <Empty>Nobody to show.</Empty>}
        <Pager offset={offset} size={PAGE} total={data?.total || 0} onPage={setOffset} />
      </div>
      {mark && <MarkPanel target={mark} onClose={() => setMark(null)} onSaved={again} />}
      {rules && <Rules rules={data.rules} onClose={() => setRules(false)} onSaved={again} />}
    </>
  )
}

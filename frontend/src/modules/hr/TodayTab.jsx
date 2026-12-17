/** HR — who is on duty, who is late or missing, and what needs a look. */
import Loading from '../../components/Loading'
import { useCallback, useEffect, useState } from 'react'
import { readMemory, writeMemory } from '../../utils/screenCache'   // SCREEN-SPEED-2
import { ChevronDown, ChevronRight, Phone, QrCode } from 'lucide-react'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { card, btnG } from '../invoices/invoiceUi'
import { ErrorBox } from '../accounts/accountsUi'
import { getHrToday, getOnDuty, hrError } from '../../services/hr.service'
import { box, dayLong, shortTime, dutyTag, stats } from './hrLogic'
import { Face, Tag, Row, Empty, Section, Stat } from './hrUi'
import MarkPanel from './MarkPanel'
import CodeScreen from './CodeScreen'
import { FixList, FixReview } from './TimeFix'

const GO = { time_fix: 'Review', request: 'Review', short: 'Fix', document: 'Open', not_in: 'Mark in', no_out: 'Add time', handover: 'Open' }

export default function TodayTab({ onGo }) {
  const isMobile = useIsMobile()
  const [data, setData] = useState(() => readMemory('hr-today'))
  const [duty, setDuty] = useState(() => readMemory('hr-duty'))
  const [open, setOpen] = useState({})
  const [mark, setMark] = useState(null)
  const [code, setCode] = useState(false)
  const [fix, setFix] = useState(null)         // id of the time fix being looked at
  const [err, setErr] = useState('')
  const load = useCallback(() => Promise.all([getHrToday(), getOnDuty()]).then(([a, b]) => { setData(a); setDuty(b); setErr(''); writeMemory('hr-today', a); writeMemory('hr-duty', b) })
    .catch((e) => setErr(hrError(e, 'Could not load today.'))), [])
  useEffect(() => { load() }, [load])
  const closeCode = useCallback(() => setCode(false), [])
  if (!data || !duty) return <><ErrorBox>{err}</ErrorBox>{!err && <div style={{ color: ds.gray }}><Loading icon="hr" text="Getting today’s team…" /></div>}</>

  const people = duty.departments.flatMap((d) => d.people)
  const act = (a) => {
    if (a.kind === 'time_fix') setFix(a.fix_id)
    else if (a.kind === 'not_in' || a.kind === 'no_out') {
      const p = people.find((x) => x.id === a.staff_id)
      setMark({ staff_id: a.staff_id, name: p?.name || a.title.replace(/ (is not clocked in|did not clock out)$/, ''), day: a.day,
        time_in: p?.day === a.day ? p.in : null, time_out: null })
    } else if (a.kind === 'handover') onGo('handover', a)
    else if (a.kind === 'request') onGo('timeoff')
    else onGo(a.kind === 'short' ? 'roster' : 'staff', a)
  }
  const fixes = duty.attention.filter((a) => a.kind === 'time_fix')
  const attention = [...duty.attention.filter((a) => !(isMobile && a.kind === 'time_fix')), ...data.attention]
  const shown = duty.departments.filter((d) => d.people.length || d.on_leave.length || data.departments.find((x) => x.id === d.id)?.people)

  return (
    <>
      <div style={stats(isMobile)}>
        <Stat label="On duty now" value={duty.totals.on_duty} sub={`of ${duty.totals.rostered} rostered`} />
        <Stat label="Late today" value={duty.totals.late} sub="after the grace time" warn={duty.totals.late > 0} />
        <Stat label="Not in yet" value={duty.totals.not_in} sub="rostered but not clocked in" warn={duty.totals.not_in > 0} />
        <Stat label="Waiting for you" value={data.waiting} sub="requests to answer" warn={data.waiting > 0} />
      </div>
      <ErrorBox>{err}</ErrorBox>
      {isMobile && fixes.length > 0 && <FixList key={fixes.map((f) => f.fix_id).join()} onDone={load} />}
      {fix && <FixReview first={fix} onClose={() => setFix(null)} onDone={load} />}
      <div style={{ display: 'grid', gap: 14, gridTemplateColumns: isMobile ? 'minmax(0,1fr)' : 'minmax(0,1.7fr) minmax(0,1fr)', alignItems: 'start' }}>
        <Section title={`${dayLong(duty.today)} · who is on`} action={<button type="button" style={{ ...btnG, minHeight: 34 }} onClick={() => setCode(true)}><QrCode size={15} />Show today’s code</button>}>
          {shown.map((d, i) => {
            const isOpen = open[d.id] ?? i === 0
            const Chevron = isOpen ? ChevronDown : ChevronRight
            const here = d.people.filter((p) => ['on', 'late'].includes(p.state)).length
            const missing = d.people.filter((p) => ['not_in', 'absent'].includes(p.state)).length
            const published = data.departments.find((x) => x.id === d.id)?.roster_out
            return (
              <div key={d.id}>
                <button type="button" aria-expanded={isOpen} onClick={() => setOpen((o) => ({ ...o, [d.id]: !isOpen }))}
                  style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 8, minHeight: 44, padding: '0 16px', border: 0, borderBottom: `1px solid ${ds.border}`, background: '#F8F9FB', cursor: 'pointer', fontFamily: ds.fontDm, color: ds.dark, textAlign: 'left' }}>
                  <Chevron size={16} /><b style={{ flex: 1 }}>{d.name}</b>
                  <span style={{ fontSize: 13, fontWeight: 700, color: missing ? '#9A4D00' : ds.gray }}>{d.people.length ? `${here} on${missing ? ` · ${missing} not in` : ''}` : published ? 'Nobody now' : 'No roster yet'}</span>
                </button>
                {isOpen && <>
                  {d.people.map((p) => {
                    const [label, tone] = dutyTag(p)
                    const [shift, hours] = p.shift ? box({ ...p.shift, kind: 'shift' }) : ['Not rostered', '']
                    return (
                      <Row key={p.id}>
                        <span style={{ display: 'flex', gap: 10, alignItems: 'center', minWidth: 0 }}><Face name={p.name} size={30} />
                          <span style={{ minWidth: 0 }}><b style={{ display: 'block' }}>{p.name}</b>
                            <span style={{ display: 'block', fontSize: 12.5, color: ds.gray }}>{[shift, !isMobile && hours, p.shift?.area, p.in && `in ${shortTime(p.in)}`, !p.has_login && 'no login'].filter(Boolean).join(' · ')}</span></span></span>
                        <span style={{ display: 'flex', gap: 8, alignItems: 'center', whiteSpace: 'nowrap' }}>
                          {['not_in', 'absent'].includes(p.state) && p.can_mark
                            ? <button type="button" style={{ ...btnG, minHeight: 36 }} onClick={() => setMark({ staff_id: p.id, name: p.name, day: p.day })}>Mark in</button>
                            : <Tag tone={tone}>{label}</Tag>}
                          {p.phone && !isMobile && <a aria-label={`Call ${p.name}`} href={`tel:${p.phone.replace(/\s/g, '')}`} style={{ color: ds.teal, display: 'inline-flex', padding: 4 }}><Phone size={15} /></a>}
                          {p.phone && isMobile && p.state === 'not_in' && <a aria-label={`Call ${p.name}`} href={`tel:${p.phone.replace(/\s/g, '')}`} style={{ color: ds.teal, display: 'inline-flex', padding: 8 }}><Phone size={17} /></a>}
                        </span>
                      </Row>
                    )
                  })}
                  {d.on_leave.map((p) => <Row key={p.id}><b>{p.name}</b><Tag tone="warn">On leave</Tag></Row>)}
                  {!d.people.length && !d.on_leave.length && <Empty>{published ? 'Nobody is rostered right now.' : 'Publish this department’s roster to see who should be working.'}</Empty>}
                </>}
              </div>
            )
          })}
          {!shown.length && <Empty>Put people into departments, then build their roster.</Empty>}
        </Section>
        <Section title="Needs your attention">
          {attention.map((a, i) => (
            <Row key={i}>
              <span style={{ minWidth: 0 }}><b>{a.title}</b><span style={{ display: 'block', fontSize: 12.5, color: ds.gray }}>{a.sub}</span></span>
              <button type="button" style={{ ...btnG, minHeight: 32, fontSize: 13, flex: 'none' }} onClick={() => act(a)}>{GO[a.kind]}</button>
            </Row>
          ))}
          {!attention.length && <div style={{ ...card, border: 0, color: ds.gray, fontSize: 13.5 }}>Nothing is waiting.</div>}
        </Section>
      </div>
      {mark && <MarkPanel target={mark} onClose={() => setMark(null)} onSaved={() => { setMark(null); load() }} />}
      {code && <CodeScreen onClose={closeCode} />}
    </>
  )
}

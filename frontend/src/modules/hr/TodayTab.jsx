/** HR-2 — who is rostered today, who is away, and what is waiting. */
import { useEffect, useState } from 'react'
import { ChevronDown, ChevronRight, Phone } from 'lucide-react'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { card, btnG } from '../invoices/invoiceUi'
import { ErrorBox } from '../accounts/accountsUi'
import { getHrToday, hrError } from '../../services/hr.service'
import { box, dayLong, stats } from './hrLogic'
import { Face, Tag, Row, Empty, Section, Stat } from './hrUi'

export default function TodayTab({ onGo }) {
  const isMobile = useIsMobile()
  const [data, setData] = useState(null)
  const [open, setOpen] = useState({})
  const [err, setErr] = useState('')
  useEffect(() => { getHrToday().then(setData).catch((e) => setErr(hrError(e, 'Could not load today.'))) }, [])
  if (!data) return <>{<ErrorBox>{err}</ErrorBox>}{!err && <div style={{ color: ds.gray }}>Loading…</div>}</>

  const act = (a) => (a.kind === 'request' ? onGo('timeoff') : a.kind === 'short' ? onGo('roster', a) : onGo('staff', a))
  const shown = data.departments.filter((d) => d.people > 0)

  return (
    <>
      <div style={stats(isMobile)}>
        <Stat label="Working today" value={data.totals.rostered} sub="on the published roster" />
        <Stat label="Off today" value={data.totals.off} sub="planned off days" />
        <Stat label="On leave" value={data.totals.leave} sub="today" />
        <Stat label="Waiting for you" value={data.waiting} sub="requests to answer" warn={data.waiting > 0} />
      </div>
      <div style={{ display: 'grid', gap: 14, gridTemplateColumns: isMobile ? 'minmax(0,1fr)' : 'minmax(0,1.7fr) minmax(0,1fr)', alignItems: 'start' }}>
        <Section title={`${dayLong(data.today)} · who is working`}>
          {shown.map((d, i) => {
            const isOpen = open[d.id] ?? i === 0
            const Chevron = isOpen ? ChevronDown : ChevronRight
            return (
              <div key={d.id}>
                <button type="button" aria-expanded={isOpen} onClick={() => setOpen((o) => ({ ...o, [d.id]: !isOpen }))}
                  style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 8, minHeight: 44, padding: '0 16px', border: 0, borderBottom: `1px solid ${ds.border}`, background: '#F8F9FB', cursor: 'pointer', fontFamily: ds.fontDm, color: ds.dark, textAlign: 'left' }}>
                  <Chevron size={16} /><b style={{ flex: 1 }}>{d.name}</b>
                  <span style={{ fontSize: 13, fontWeight: 700, color: ds.gray }}>{d.roster_out ? `${d.working.length} of ${d.people}` : 'No roster yet'}</span>
                </button>
                {isOpen && <>
                  {d.working.map((w) => {
                    const [label, hours, tone] = box({ ...w, name: w.shift })
                    return (
                      <Row key={w.id}>
                        <span style={{ display: 'flex', gap: 10, alignItems: 'center', minWidth: 0 }}><Face name={w.name} size={30} />
                          <span style={{ minWidth: 0 }}><b style={{ display: 'block' }}>{w.name}</b><span style={{ display: 'block', fontSize: 12.5, color: ds.gray }}>{[w.job_title, w.area, isMobile && hours].filter(Boolean).join(' · ')}</span></span></span>
                        <span style={{ display: 'flex', gap: 10, alignItems: 'center', whiteSpace: 'nowrap' }}>
                          {!isMobile && <span style={{ color: ds.gray }}>{hours}</span>}
                          <Tag tone={tone === 'day' ? 'ok' : 'off'}>{label}</Tag>
                          {w.phone && <a aria-label={`Call ${w.name}`} href={`tel:${w.phone.replace(/\s/g, '')}`} style={{ color: ds.teal, display: 'inline-flex', padding: 4 }}><Phone size={15} /></a>}
                        </span>
                      </Row>
                    )
                  })}
                  {d.on_leave.map((p) => <Row key={p.id}><b>{p.name}</b><Tag tone="warn">On leave</Tag></Row>)}
                  {!d.working.length && !d.on_leave.length && <Empty>{d.roster_out ? 'Nobody is rostered today.' : 'Publish this department’s roster to see who is working.'}</Empty>}
                </>}
              </div>
            )
          })}
          {!shown.length && <Empty>Put people into departments, then build their roster.</Empty>}
        </Section>
        <Section title="Needs your attention">
          {data.attention.map((a, i) => (
            <Row key={i}>
              <span style={{ minWidth: 0 }}><b>{a.title}</b><span style={{ display: 'block', fontSize: 12.5, color: ds.gray }}>{a.sub}</span></span>
              {(a.kind !== 'document' || data.departments.length > 0) && <button type="button" style={{ ...btnG, minHeight: 32, fontSize: 13, flex: 'none' }} onClick={() => act(a)}>{a.kind === 'request' ? 'Review' : a.kind === 'short' ? 'Fix' : 'Open'}</button>}
            </Row>
          ))}
          {!data.attention.length && <div style={{ ...card, border: 0, color: ds.gray, fontSize: 13.5 }}>Nothing is waiting.</div>}
        </Section>
      </div>
    </>
  )
}

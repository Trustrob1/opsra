/** HR-2 — a person's own shifts, time off and requests. */
import Loading from '../../components/Loading'
import { useCallback, useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { card, btnP, btnG } from '../invoices/invoiceUi'
import { ErrorBox, Pager } from '../accounts/accountsUi'
import { getMyWork, answerSwap, cancelRequest, hrError } from '../../services/hr.service'
import { STATUS, requestTitle, requestSub, addDays, span, dayLong, box, stats, boxColours } from './hrLogic'
import { Tag, Section, Row, Empty, Stat } from './hrUi'
import RequestForm from './RequestForm'
import ClockCard from './ClockCard'
import { MyTimeFixes } from './TimeFix'
import MyAdvances from './MyAdvances'

const PAGE = 5

export default function MyWork() {
  const isMobile = useIsMobile()
  const [week, setWeek] = useState('')
  const [data, setData] = useState(null)
  const [tick, setTick] = useState(0)
  const [adding, setAdding] = useState(false)
  const [offset, setOffset] = useState(0)
  const [err, setErr] = useState('')
  useEffect(() => {
    let live = true
    getMyWork(week).then((r) => { if (live) setData(r) }).catch((e) => { if (live) setErr(hrError(e, 'Could not load your work.')) })
    return () => { live = false }
  }, [week, tick])
  const again = useCallback(() => { setAdding(false); setTick((t) => t + 1) }, [])
  const act = (p) => { setErr(''); p.then(again).catch((e) => { setErr(hrError(e)); again() }) }

  const wrap = (children) => <div style={{ padding: 'clamp(12px, 2.5vw, 28px)', display: 'grid', gridTemplateColumns: 'minmax(0,1fr)', gap: 14, fontFamily: ds.fontDm, color: ds.dark, alignContent: 'start' }}>{children}</div>
  if (!data) return wrap(err ? <ErrorBox>{err}</ErrorBox> : <div style={{ color: ds.gray }}><Loading icon="hr" text="Getting your work…" /></div>)
  if (!data.staff) return wrap(<div style={{ ...card, color: ds.gray }}>You don’t have a staff record yet. Ask HR to add you.</div>)

  const [label, hours] = box(data.now.cell, data.now.leave)
  const main = data.balances[0]
  const waiting = data.requests.filter((r) => ['waiting', 'asked_colleague'].includes(r.status)).length
  const shiftRow = (s) => {
    const [name, time, tone] = box(s.cell, s.leave)
    const [bg, color] = boxColours(tone)
    return (
      <Row key={s.day}>
        <b style={{ width: 96, flex: 'none', color: s.day === data.today ? ds.teal : ds.dark }}>{dayLong(s.day)}</b>
        <span style={{ flex: 1, color: ds.gray }}>{time || (name === 'Off' ? 'Rest day' : '')}{s.cell?.area && !s.leave ? ` · ${s.cell.area}` : ''}</span>
        {name ? <span style={{ background: bg, color, borderRadius: 999, padding: '3px 10px', fontSize: 12.5, fontWeight: 700 }}>{name}</span> : <span style={{ color: ds.gray, fontSize: 12.5 }}>Not set</span>}
      </Row>
    )
  }
  const shown = data.requests.slice(offset, offset + PAGE)

  return wrap(
    <>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
        <h1 style={{ margin: 0, fontSize: 22 }}>My work</h1>
        <button type="button" style={btnP} onClick={() => setAdding(true)}><Plus size={16} />New request</button>
      </div>
      <ErrorBox>{err}</ErrorBox>
      {data.staff.status === 'active' && <ClockCard />}
      {data.staff.status === 'active' && <MyTimeFixes />}
      {data.asked_me.map((r) => (
        <div key={r.id} style={{ ...card, borderColor: ds.teal, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <span style={{ flex: '1 1 220px' }}><b>{r.name} asks to swap with you</b><span style={{ display: 'block', fontSize: 13, color: ds.gray }}>
            {dayLong(r.date_from)}: you would work {box(r.swap?.mine)[0].toLowerCase()} {box(r.swap?.mine)[1]}</span></span>
          <button type="button" style={{ ...btnG, minWidth: 90 }} onClick={() => act(answerSwap(r.id, false))}>No</button>
          <button type="button" style={{ ...btnP, minWidth: 90 }} onClick={() => act(answerSwap(r.id, true))}>Yes</button>
        </div>
      ))}
      {isMobile && <MyAdvances />}
      <div style={stats(isMobile)}>
        <Stat label="Today" value={label || '—'} sub={[hours, data.now.cell?.area].filter(Boolean).join(' · ') || (label ? '' : 'No shift set')} />
        <Stat label="Next off day" value={data.next_off ? dayLong(data.next_off) : '—'} />
        <Stat label={`${main?.name || 'Leave'} left`} value={main?.left === null || main?.left === undefined ? 'No limit' : `${main.left} days`} sub={main?.allowed ? `of ${main.allowed} this year` : ''} />
        <Stat label="My requests waiting" value={waiting} warn={waiting > 0} />
      </div>
      <div style={{ display: 'grid', gap: 14, gridTemplateColumns: isMobile ? 'minmax(0,1fr)' : 'minmax(0,1fr) minmax(0,1.25fr)', alignItems: 'start' }}>
        <Section title="My shifts" hint={span(data.week, addDays(data.week, 6))}
          action={<span style={{ display: 'flex', gap: 6 }}>
            <button type="button" aria-label="Week before" style={{ ...btnG, minHeight: 32, padding: '0 8px' }} onClick={() => setWeek(addDays(data.week, -7))}><ChevronLeft size={15} /></button>
            <button type="button" aria-label="Week after" style={{ ...btnG, minHeight: 32, padding: '0 8px' }} onClick={() => setWeek(addDays(data.week, 7))}><ChevronRight size={15} /></button>
          </span>}>
          {data.shifts.map(shiftRow)}
        </Section>
        <div style={{ display: 'grid', gap: 14, minWidth: 0 }}>
          <Section title="My requests">
            {shown.map((r) => (
              <Row key={r.id}>
                <span style={{ minWidth: 0 }}><b>{requestTitle(r)}</b><span style={{ display: 'block', fontSize: 12.5, color: ds.gray }}>{requestSub(r)}</span>
                  {r.note && <span style={{ display: 'block', fontSize: 12.5 }}>“{r.note}”</span>}</span>
                <span style={{ display: 'flex', gap: 8, alignItems: 'center', flex: 'none' }}>
                  <Tag tone={STATUS[r.status][1]}>{r.status === 'asked_colleague' ? `Waiting for ${r.with_name?.split(' ')[0]}` : STATUS[r.status][0]}</Tag>
                  {['waiting', 'asked_colleague'].includes(r.status) && <button type="button" style={{ ...btnG, minHeight: 32, fontSize: 13, color: '#B42318' }} onClick={() => { if (window.confirm('Cancel this request?')) act(cancelRequest(r.id)) }}>Cancel</button>}
                </span>
              </Row>
            ))}
            {!data.requests.length && <Empty>You have not asked for anything yet.</Empty>}
            {data.requests.length > PAGE && <Pager offset={offset} size={PAGE} total={data.requests.length} onPage={setOffset} />}
          </Section>
          {!isMobile && <MyAdvances />}
          <Section title="My time off">
            {data.balances.map((b) => <Row key={b.type_id}><b>{b.name}</b><span style={{ color: ds.gray }}>{b.left === null ? `${b.used} taken this year` : `${b.left} of ${b.allowed} days left`}{b.from ? ' · not yet' : ''}</span></Row>)}
          </Section>
        </div>
      </div>
      {adding && <RequestForm types={data.types} today={data.today} shifts={data.coming} preset={{ goes_to: data.goes_to }} onClose={() => setAdding(false)} onSaved={again} />}
    </>,
  )
}

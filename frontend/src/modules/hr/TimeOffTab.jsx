/** HR-2 — requests to answer, who is away, and the leave rules. */
import Loading from '../../components/Loading'
import { useCallback, useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight, Paperclip, Plus, Settings } from 'lucide-react'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { btnP, btnG, btnDanger } from '../invoices/invoiceUi'
import { ErrorBox, Pager, Chips } from '../accounts/accountsUi'
import { listRequests, getAway, decideRequest, cancelRequest, getRequestFile, hrError } from '../../services/hr.service'
import { STATUS, requestTitle, requestSub, span, addMonths, monthName, box, stats } from './hrLogic'
import { Face, Tag, Section, Row, Empty, Stat } from './hrUi'
import RequestForm from './RequestForm'
import LeaveSettings from './LeaveSettings'

const PAGE = 20

export default function TimeOffTab({ team }) {
  const isMobile = useIsMobile()
  const [status, setStatus] = useState('waiting')
  const [offset, setOffset] = useState(0)
  const [data, setData] = useState(null)
  const [month, setMonth] = useState(team.today.slice(0, 7))
  const [away, setAway] = useState(null)
  const [tick, setTick] = useState(0)
  const [adding, setAdding] = useState(false)
  const [settings, setSettings] = useState(false)
  const [err, setErr] = useState('')

  useEffect(() => {
    let live = true
    listRequests({ status, limit: PAGE, offset }).then((r) => { if (live) setData(r) }).catch((e) => { if (live) setErr(hrError(e, 'Could not load the requests.')) })
    return () => { live = false }
  }, [status, offset, tick])
  useEffect(() => {
    let live = true
    getAway(month).then((r) => { if (live) setAway(r) }).catch((e) => { if (live) setErr(hrError(e)) })
    return () => { live = false }
  }, [month, tick])
  const again = useCallback(() => { setAdding(false); setTick((t) => t + 1) }, [])
  const act = (p) => { setErr(''); return p.then(again).catch((e) => { setErr(hrError(e)); again() }) }
  const decline = (r) => {
    const note = window.prompt(`Decline ${r.name}’s request? You can give a reason.`, '')
    if (note !== null) act(decideRequest(r.id, false, note))
  }
  const view = (id) => {
    const tab = window.open('', '_blank')
    getRequestFile(id).then((r) => { if (tab) { tab.opener = null; tab.location = r.url } }).catch((e) => { tab?.close(); setErr(hrError(e)) })
  }
  if (settings) return <LeaveSettings onBack={() => { setSettings(false); setTick((t) => t + 1) }} />
  const s = away?.stats
  const small = { minHeight: 36 }
  const swapLine = (r) => {
    const [mine] = box(r.swap?.mine); const [theirs] = box(r.swap?.theirs)
    return theirs && r.swap?.theirs?.kind === 'shift' ? `${r.name} takes ${theirs.toLowerCase()}, ${r.with_name} takes ${mine.toLowerCase()}` : `${r.with_name} covers the ${mine.toLowerCase()} shift`
  }

  return (
    <>
      {s && <div style={stats(isMobile)}>
        <Stat label="Waiting" value={s.waiting} sub="leave and other requests" warn={s.waiting > 0} />
        <Stat label="Swaps waiting" value={s.swaps} sub="shift swaps" warn={s.swaps > 0} />
        <Stat label="Away today" value={s.away_today} sub="on leave" />
        <Stat label="Away next 30 days" value={s.away_30} sub="people" />
      </div>}
      <ErrorBox>{err}</ErrorBox>
      <div style={{ display: 'grid', gap: 14, gridTemplateColumns: isMobile ? 'minmax(0,1fr)' : 'minmax(0,1.9fr) minmax(0,1fr)', alignItems: 'start' }}>
        <Section title="Requests" action={<button type="button" style={{ ...btnP, minHeight: 34 }} onClick={() => setAdding(true)}><Plus size={15} />New request</button>}>
          <div style={{ display: 'flex', padding: '8px 14px', borderBottom: `1px solid ${ds.border}` }}>
            <Chips label="Show" options={[['waiting', 'Waiting'], ['approved', 'Approved'], ['declined', 'Declined']]} value={status} onPick={(v) => { setStatus(v); setOffset(0); setData(null) }} />
          </div>
          {!data && !err && <Empty><Loading list /></Empty>}
          {data?.items.map((r) => (
            <div key={r.id} style={{ padding: '11px 16px', borderBottom: '1px solid #EEF0F4' }}>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                <span style={{ display: 'flex', gap: 10, alignItems: 'center', flex: '1 1 200px', minWidth: 0 }}><Face name={r.name} size={32} />
                  <span style={{ minWidth: 0 }}><b style={{ display: 'block' }}>{r.name}</b><span style={{ display: 'block', fontSize: 12.5, color: ds.gray }}>{[r.job_title, r.left !== undefined && r.left !== null && `${r.left} days left`].filter(Boolean).join(' · ') || r.department}</span></span></span>
                <span style={{ flex: '1 1 190px', minWidth: 0 }}><b style={{ display: 'block' }}>{requestTitle(r)}</b><span style={{ display: 'block', fontSize: 12.5, color: ds.gray }}>{r.kind === 'swap' ? swapLine(r) : requestSub(r)}{r.kind === 'leave' && r.reason ? ` · “${r.reason}”` : ''}</span></span>
                <span style={{ display: 'flex', gap: 8, alignItems: 'center', marginLeft: 'auto' }}>
                  {r.has_file && <button type="button" aria-label="Open the attachment" style={{ ...btnG, ...small, padding: '0 9px' }} onClick={() => view(r.id)}><Paperclip size={15} /></button>}
                  {r.can_decide ? <>
                    <button type="button" style={{ ...btnDanger, ...small }} onClick={() => decline(r)}>Decline</button>
                    <button type="button" style={{ ...btnP, ...small }} onClick={() => act(decideRequest(r.id, true))}>Approve</button>
                  </> : <Tag tone={STATUS[r.status][1]}>{r.status === 'asked_colleague' ? `Waiting for ${r.with_name}` : STATUS[r.status][0]}</Tag>}
                  {r.can_cancel && <button type="button" style={{ ...btnG, ...small }} onClick={() => { if (window.confirm(`Cancel ${r.name}’s approved leave?`)) act(cancelRequest(r.id)) }}>Cancel</button>}
                </span>
              </div>
              {r.warnings?.length > 0 && <div style={{ marginTop: 8, background: '#FFF3E0', color: '#8A5200', borderRadius: 8, padding: '7px 10px', fontSize: 13, fontWeight: 600 }}>{r.warnings.join(' ')}</div>}
              {r.note && <div style={{ marginTop: 6, fontSize: 12.5, color: ds.gray }}>“{r.note}”</div>}
            </div>
          ))}
          {data && !data.items.length && <Empty>{status === 'waiting' ? 'Nothing is waiting.' : 'Nothing here yet.'}</Empty>}
          <Pager offset={offset} size={PAGE} total={data?.total || 0} onPage={setOffset} />
        </Section>
        <Section title="Who is away">
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '8px 12px', borderBottom: `1px solid ${ds.border}` }}>
            <button type="button" aria-label="Month before" style={{ ...btnG, minHeight: 34, padding: '0 9px' }} onClick={() => setMonth((m) => addMonths(m, -1))}><ChevronLeft size={15} /></button>
            <b style={{ flex: 1, textAlign: 'center', fontSize: 14 }}>{monthName(month)}</b>
            <button type="button" aria-label="Month after" style={{ ...btnG, minHeight: 34, padding: '0 9px' }} onClick={() => setMonth((m) => addMonths(m, 1))}><ChevronRight size={15} /></button>
          </div>
          {away?.items.map((r) => (
            <Row key={r.id}>
              <span style={{ display: 'flex', gap: 10, alignItems: 'center', minWidth: 0 }}><Face name={r.name} size={30} /><span><b style={{ display: 'block' }}>{r.name}</b><span style={{ display: 'block', fontSize: 12.5, color: ds.gray }}>{r.department || ''}</span></span></span>
              <span style={{ textAlign: 'right', whiteSpace: 'nowrap' }}><b style={{ display: 'block', fontSize: 13 }}>{span(r.date_from, r.date_to)}</b><span style={{ fontSize: 12.5, color: ds.gray }}>{r.type}</span></span>
            </Row>
          ))}
          {away && !away.items.length && <Empty>Nobody is away this month.</Empty>}
          {team.manage && <div style={{ padding: 12, display: 'grid' }}><button type="button" style={btnG} onClick={() => setSettings(true)}><Settings size={15} />Leave types and days allowed</button></div>}
        </Section>
      </div>
      {adding && <RequestForm types={team.types.filter((t) => t.is_active !== false)} today={team.today} people={team.people} meStaffId={team.me_staff_id} onClose={() => setAdding(false)} onSaved={again} />}
    </>
  )
}

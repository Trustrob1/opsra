/**
 * frontend/src/modules/hr/HrModule.jsx
 * HR — today, staff, the roster, time off and departments. The server decides who may use it.
 * HR people see everything; a department head sees Today, Roster, Time off, Attendance and Handover for their own department.
 * (Departments & Teams moved here from Admin.)
 */
import Loading from '../../components/Loading'
import { useCallback, useEffect, useState } from 'react'
import { readMemory, writeMemory } from '../../utils/screenCache'   // SCREEN-SPEED-2
import { ArrowLeftRight, Banknote, Boxes, CalendarDays, Clock, House, Sun, UsersRound, Users } from 'lucide-react'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { card } from '../invoices/invoiceUi'
import { ErrorBox } from '../accounts/accountsUi'
import { getHrMe, getHrSetup, getHrTeam, hrError } from '../../services/hr.service'
import TeamsConfig from '../admin/TeamsConfig'
import StaffList from './StaffList'
import StaffPage from './StaffPage'
import Departments from './Departments'
import TodayTab from './TodayTab'
import RosterTab from './RosterTab'
import TimeOffTab from './TimeOffTab'
import AttendanceTab from './AttendanceTab'
import HandoverTab from './HandoverTab'
import AdvancesTab from './AdvancesTab'

export default function HrModule() {
  const isMobile = useIsMobile()
  const [who, setWho] = useState(() => readMemory('hr-who'))          // {manage, head_of}
  const [setup, setSetup] = useState(() => readMemory('hr-setup'))      // HR people only
  const [team, setTeam] = useState(() => readMemory('hr-team'))
  const [err, setErr] = useState('')
  const [tab, setTab] = useState('today')
  const [openId, setOpenId] = useState(null)
  const [rosterStart, setRosterStart] = useState(null)
  const [handoverStart, setHandoverStart] = useState(null)
  const [filters, setFilters] = useState({ view: 'all', q: '', department_id: '', offset: 0 })

  const fail = useCallback((e) => setErr(hrError(e, 'Could not load HR. Please refresh.')), [])
  const load = useCallback((manage) => {
    // the staff list first: opening it makes a record for every login
    const first = manage ? getHrSetup().then((s) => { setSetup(s); writeMemory('hr-setup', s) }) : Promise.resolve()
    return first.then(() => getHrTeam()).then((r) => { setTeam(r); setErr(''); writeMemory('hr-team', r) }).catch(fail)
  }, [fail])
  useEffect(() => {
    getHrMe().then((m) => { setWho(m); writeMemory('hr-who', m); if (m.manage || m.head_of.length) load(m.manage) }).catch(fail)
  }, [load, fail])

  const wrap = (children) => <div style={{ padding: 'clamp(12px, 2.5vw, 28px)', display: 'grid', gridTemplateColumns: 'minmax(0,1fr)', gap: 14, fontFamily: ds.fontDm, color: ds.dark, alignContent: 'start' }}>{children}</div>
  const loading = wrap(err ? <ErrorBox>{err}</ErrorBox> : <div style={{ color: ds.gray }}><Loading icon="hr" text="Opening HR…" /></div>)
  if (!who) return loading
  if (!who.manage && !who.head_of.length) return wrap(<div style={{ ...card, color: ds.gray }}>You don’t have access to HR.</div>)
  if (!team || (who.manage && !setup)) return loading

  const tabs = [['today', 'Today', House], ...(who.manage ? [['staff', 'Staff', Users]] : []), ['roster', 'Roster', CalendarDays], ['timeoff', 'Time off', Sun], ['attendance', 'Attendance', Clock], ['handover', 'Handover', ArrowLeftRight],
    ...(who.advances ? [['advances', 'Advances', Banknote]] : []),
    ...(who.manage ? [['departments', 'Departments', Boxes]] : []), ...(setup?.me.teams_setup ? [['teams', 'Teams', UsersRound]] : [])]
  const pick = (id) => { setTab(id); setOpenId(null); setRosterStart(null); setHandoverStart(null); if (id !== 'teams') load(who.manage) }
  const go = (to, from) => {
    if (to === 'staff') { if (!who.manage) return; pick('staff'); setOpenId(from.staff_id || null); return }
    pick(to)
    if (to === 'roster') setRosterStart(from)
    if (to === 'handover') setHandoverStart(from)
  }

  return wrap(
    <>
      <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap', borderBottom: `1px solid ${ds.border}` }}>
        <h1 style={{ margin: 0, fontSize: 22 }}>HR</h1>
        <div role="tablist" style={{ display: 'flex', gap: 4, maxWidth: '100%', overflowX: 'auto' }}>
          {tabs.map(([id, label, icon]) => {
            const Icon = icon
            return (
              <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => pick(id)}
                style={{ minHeight: 44, padding: '0 10px', whiteSpace: 'nowrap', border: 0, borderBottom: `3px solid ${tab === id ? ds.teal : 'transparent'}`, background: 'transparent', fontFamily: ds.fontDm, fontSize: 14.5, fontWeight: 700, color: tab === id ? ds.dark : ds.gray, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                {!isMobile && <Icon size={16} />}{label}
              </button>
            )
          })}
        </div>
      </div>
      <ErrorBox>{err}</ErrorBox>
      {tab === 'today' && <TodayTab onGo={go} />}
      {tab === 'staff' && who.manage && (openId
        ? <StaffPage setup={setup} staffId={openId} onBack={() => setOpenId(null)} onChanged={() => load(true)} />
        : <StaffList setup={setup} filters={filters} setFilters={setFilters} onOpen={setOpenId} onChanged={() => load(true)} />)}
      {tab === 'roster' && <RosterTab key={rosterStart?.department_id || 'roster'} team={team} start={rosterStart} />}
      {tab === 'timeoff' && <TimeOffTab team={team} />}
      {tab === 'attendance' && <AttendanceTab team={team} />}
      {tab === 'handover' && <HandoverTab team={team} start={handoverStart} />}
      {tab === 'advances' && who.advances && <AdvancesTab team={team} />}
      {tab === 'departments' && who.manage && <Departments setup={setup} onChanged={() => load(true)} onSeePeople={(id) => { setFilters({ view: 'all', q: '', department_id: id, offset: 0 }); pick('staff') }} />}
      {tab === 'teams' && <TeamsConfig />}
    </>,
  )
}

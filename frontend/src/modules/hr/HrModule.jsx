/**
 * frontend/src/modules/hr/HrModule.jsx
 * HR-1 — staff records and departments. The server decides who may use it.
 * (Departments & Teams moved here from Admin.)
 */
import { useCallback, useEffect, useState } from 'react'
import { Boxes, UsersRound, Users } from 'lucide-react'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { card } from '../invoices/invoiceUi'
import { ErrorBox } from '../accounts/accountsUi'
import { getHrSetup, hrError } from '../../services/hr.service'
import TeamsConfig from '../admin/TeamsConfig'
import StaffList from './StaffList'
import StaffPage from './StaffPage'
import Departments from './Departments'

export default function HrModule() {
  const isMobile = useIsMobile()
  const [setup, setSetup] = useState(null)
  const [err, setErr] = useState('')
  const [tab, setTab] = useState('staff')
  const [openId, setOpenId] = useState(null)
  const [filters, setFilters] = useState({ view: 'all', q: '', department_id: '', offset: 0 })

  const load = useCallback(() => getHrSetup().then((r) => { setSetup(r); setErr('') }).catch((e) => setErr(hrError(e, 'Could not load HR. Please refresh.'))), [])
  useEffect(() => { load() }, [load])

  const wrap = (children) => <div style={{ padding: 'clamp(12px, 2.5vw, 28px)', display: 'grid', gridTemplateColumns: 'minmax(0,1fr)', gap: 14, fontFamily: ds.fontDm, color: ds.dark, alignContent: 'start' }}>{children}</div>
  if (!setup) return wrap(err ? <ErrorBox>{err}</ErrorBox> : <div style={{ color: ds.gray }}>Loading…</div>)
  if (!setup.me.manage) return wrap(<div style={{ ...card, color: ds.gray }}>You don’t have access to HR.</div>)

  const tabs = [['staff', 'Staff', Users], ['departments', 'Departments', Boxes], ...(setup.me.teams_setup ? [['teams', 'Teams', UsersRound]] : [])]
  const pick = (id) => { setTab(id); setOpenId(null); if (id !== 'teams') load() }

  return wrap(
    <>
      <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap', borderBottom: `1px solid ${ds.border}` }}>
        <h1 style={{ margin: 0, fontSize: 22 }}>HR</h1>
        <div role="tablist" style={{ display: 'flex', gap: 4 }}>
          {tabs.map(([id, label, icon]) => {
            const Icon = icon
            return (
              <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => pick(id)}
                style={{ minHeight: 44, padding: '0 10px', border: 0, borderBottom: `3px solid ${tab === id ? ds.teal : 'transparent'}`, background: 'transparent', fontFamily: ds.fontDm, fontSize: 14.5, fontWeight: 700, color: tab === id ? ds.dark : ds.gray, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                {!isMobile && <Icon size={16} />}{label}
              </button>
            )
          })}
        </div>
      </div>
      <ErrorBox>{err}</ErrorBox>
      {tab === 'staff' && (openId
        ? <StaffPage setup={setup} staffId={openId} onBack={() => setOpenId(null)} onChanged={load} />
        : <StaffList setup={setup} filters={filters} setFilters={setFilters} onOpen={setOpenId} onChanged={load} />)}
      {tab === 'departments' && <Departments setup={setup} onChanged={load} onSeePeople={(id) => { setFilters({ view: 'all', q: '', department_id: id, offset: 0 }); pick('staff') }} />}
      {tab === 'teams' && <TeamsConfig />}
    </>,
  )
}

/**
 * frontend/src/modules/hospitality/RequestsScreen.jsx
 * REQ-ONE-1 - Reservations → Requests: one screen, one row of controls.
 * A switch says what you are looking at (Open, Done, Declined, All); kind of request and dates are drop-downs; Board / Table is a small toggle.
 * Open starts on the live board, the others on the table with paging. Replaces the separate Requests and All requests tabs.
 */
import { useEffect, useState } from 'react'
import { ds } from '../../utils/ds'
import RequestsTab from './RequestsTab'
import AllRequests from './AllRequests'
import { TYPE_FILTERS } from './requestsFilters'
import { btnP, btnG } from '../inventory/stockUi'
import { NewServiceDialog, SetupServices } from './ServiceDesk'     // SERVICES-1

const SCOPES = [['open', 'Open'], ['done', 'Done'], ['declined', 'Declined'], ['all', 'All']]
const DAYS = [[1, 'Today'], [7, 'Last 7 days'], [30, 'Last 30 days'], [90, 'Last 90 days']]
const field = { minHeight: 40, border: `1px solid ${ds.border}`, borderRadius: 10, padding: '0 12px', fontSize: 14, fontFamily: ds.fontDm, background: '#fff' }
const on = (active) => (active ? { borderColor: ds.teal, color: ds.teal, fontWeight: 700 } : {})

export default function RequestsScreen({ property, properties = [], canAct = true, canManage = false, refreshKey, onChanged, openCount = 0 }) {
  const [serving, setServing] = useState('')     // SERVICES-1: '', 'new' or 'setup'
  const [own, setOwn] = useState(0)
  const [said, setSaid] = useState('')
  const fresh = `${refreshKey ?? 0}-${own}`
  const [scope, setScope] = useState('open')
  const [type, setType] = useState('all')
  const [days, setDays] = useState(30)
  const [typed, setTyped] = useState('')
  const [q, setQ] = useState('')
  const [mode, setMode] = useState('board')
  useEffect(() => { const t = setTimeout(() => setQ(typed.trim()), 350); return () => clearTimeout(t) }, [typed])
  const pickScope = (k) => { setScope(k); setMode(k === 'open' ? 'board' : 'table') }
  const live = scope === 'open' && mode === 'board'
  return (
    <div style={{ padding: 14, display: 'grid', gap: 12 }}>
      {canAct && (
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
          {canManage && <button type="button" style={{ ...btnG, minHeight: 44 }} onClick={() => { setSaid(''); setServing('setup') }}>Set up services</button>}
          <button type="button" style={{ ...btnP, minHeight: 44 }} onClick={() => { setSaid(''); setServing('new') }}>+ New laundry</button>
        </div>)}
      {said && <div role="status" style={{ color: ds.tealDark, fontSize: 14 }}>{said}</div>}
      {serving === 'new' && <NewServiceDialog property={property} canManage={canManage} onClose={() => setServing('')} onSetup={() => setServing('setup')}
        onDone={(t) => { setServing(''); setSaid(t); setOwn((n) => n + 1); if (onChanged) onChanged() }} />}
      {serving === 'setup' && <SetupServices property={property} properties={properties} onClose={() => setServing('')} onDone={(t) => { setServing(''); setSaid(t) }} />}
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        <div role="tablist" aria-label="Show requests" style={{ display: 'inline-flex', gap: 2, padding: 3, background: '#EEF0F4', borderRadius: 12, overflowX: 'auto', maxWidth: '100%' }}>
          {SCOPES.map(([k, t]) => (
            <button key={k} type="button" role="tab" aria-selected={scope === k} onClick={() => pickScope(k)}
              style={{ minHeight: 40, padding: '0 16px', border: 0, borderRadius: 9, background: scope === k ? '#fff' : 'transparent', boxShadow: scope === k ? '0 1px 2px rgba(16,24,40,.15)' : 'none', fontFamily: ds.fontDm, fontSize: 14, fontWeight: 700, color: scope === k ? ds.dark : ds.gray, cursor: 'pointer', whiteSpace: 'nowrap' }}>
              {t}{k === 'open' && openCount > 0 && <span style={{ marginLeft: 6, background: scope === k ? '#FFF1D6' : '#E3E6EC', color: scope === k ? '#8A5A00' : ds.gray, borderRadius: 999, fontSize: 12, padding: '1px 8px' }}>{openCount}</span>}
            </button>))}
        </div>
        <span style={{ flex: 1 }} />
        <input aria-label="Search requests" placeholder="Search room, guest or request" value={typed} onChange={(e) => setTyped(e.target.value)} style={{ ...field, flex: '1 1 220px', maxWidth: 320 }} />
        <select aria-label="Kind of request" value={type} onChange={(e) => setType(e.target.value)} style={{ ...field, ...on(type !== 'all') }}>
          {TYPE_FILTERS.map(([k, t]) => <option key={k} value={k}>{k === 'all' ? 'Type: All' : t}</option>)}
        </select>
        {scope !== 'open' && (
          <select aria-label="Period" value={days} onChange={(e) => setDays(Number(e.target.value))} style={field}>
            {DAYS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>)}
        <div role="group" aria-label="View" style={{ display: 'inline-flex', border: `1px solid ${ds.border}`, borderRadius: 10, overflow: 'hidden' }}>
          {[['board', 'Board'], ['table', 'Table']].map(([k, t]) => (
            <button key={k} type="button" aria-pressed={mode === k} onClick={() => setMode(k)}
              style={{ minHeight: 40, padding: '0 14px', border: 0, background: mode === k ? ds.mint : '#fff', color: mode === k ? ds.teal : ds.gray, fontFamily: ds.fontDm, fontSize: 14, fontWeight: 700, cursor: 'pointer' }}>{t}</button>))}
        </div>
      </div>
      {live
        ? <RequestsTab property={property} canAct={canAct} refreshKey={fresh} onChanged={onChanged} type={type} q={q} />
        : <AllRequests key={`${scope}|${type}|${days}|${q}|${mode}`} property={property} canAct={canAct} refreshKey={fresh} onChanged={onChanged}
          status={scope} type={type} days={scope === 'open' ? 90 : days} q={q} mode={mode} />}
    </div>
  )
}

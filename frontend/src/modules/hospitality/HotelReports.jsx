/**
 * frontend/src/modules/hospitality/HotelReports.jsx
 * REPORT-2 — Reports for a hotel business: Hotel performance first (managers), the other business reports in a second tab.
 */
import { useEffect, useState } from 'react'
import { pill } from './tabPill'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { card, errBox } from '../inventory/stockUi'
import { getOverview, getProperties, hospError } from '../../services/hospitality.service'
import ReportsModule from '../reports/ReportsModule'
import HotelReport from './HotelReport'

export default function HotelReports({ user }) {
  const isMobile = useIsMobile()
  const pad = { padding: isMobile ? 16 : '24px 28px 0', fontFamily: ds.fontDm }
  const [state, setState] = useState(null)
  const [propertyId, setPropertyId] = useState('')
  const [tab, setTab] = useState('')
  const [err, setErr] = useState('')
  // same people the other business reports allow today
  const business = ['owner', 'ops_manager'].includes(user?.roles?.template) || !!user?.roles?.department_id

  useEffect(() => {
    Promise.all([getOverview(), getProperties()])
      .then(([o, p]) => { setState({ canManage: !!o.can_manage, properties: p }); setPropertyId(p[0]?.id || '') })
      .catch((e) => { setErr(hospError(e)); setState({ canManage: false, properties: [] }) })
  }, [])

  if (!state) return <div style={{ ...pad, color: ds.gray }}>Loading…</div>
  const tabs = [...(state.canManage ? [['hotel', 'Hotel performance']] : []), ...(business ? [['business', 'Sales and support']] : [])]
  const on = tab || tabs[0]?.[0]
  const property = state.properties.find((p) => p.id === propertyId)
  return (
    <div>
      <div style={{ ...pad, display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <h1 style={{ margin: '0 6px 0 0', fontSize: 22, color: ds.dark }}>Reports</h1>
        {tabs.length > 1 && <div role="tablist" style={{ display: 'flex', gap: 6 }}>
          {tabs.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={on === k} style={pill(on === k)} onClick={() => setTab(k)}>{l}</button>)}</div>}
        {on === 'hotel' && state.properties.length > 1 && (
          <select aria-label="Property" value={propertyId} onChange={(e) => setPropertyId(e.target.value)} style={{ marginLeft: 'auto', minHeight: 42, borderRadius: 10, border: `1.5px solid ${ds.border}`, padding: '0 12px', fontSize: 14 }}>
            {state.properties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>)}
      </div>
      {err && <div style={{ ...pad, paddingTop: 12 }}><div style={errBox} role="alert">{err}</div></div>}
      {on === 'hotel' && <div style={{ padding: isMobile ? 16 : '16px 28px 28px', fontFamily: ds.fontDm }}>
        {property ? <HotelReport key={property.id} property={property} /> : <div style={card}>Set up your property first under Home.</div>}</div>}
      {on === 'business' && <ReportsModule user={user} />}
      {!on && !err && <div style={{ ...pad, color: ds.gray }}>There are no reports for your role.</div>}
    </div>
  )
}

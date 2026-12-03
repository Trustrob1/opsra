/**
 * frontend/src/modules/hospitality/HospitalityModule.jsx
 * HOSP-1 — the home of a hotel / shortlet business: Overview, Rooms and prices, Settings.
 * A business with no property yet (and no finished set-up) is taken to the set-up wizard.
 */
import { useCallback, useEffect, useState } from 'react'
import { pill } from './tabPill'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { card, btnG, errBox } from '../inventory/stockUi'
import { getOverview, getProperties, hospError } from '../../services/hospitality.service'
import HospitalityOnboarding from './HospitalityOnboarding'
import HospitalityRooms from './HospitalityRooms'
import HospitalitySettings from './HospitalitySettings'
import HospitalityAccounts from './HospitalityAccounts'   // HOSP-2c
import { HospitalityDashboard } from './HospitalityDashboard'   // HOSP-7b
import RoomsBoard from './RoomsBoard'   // HOSP-8a
import HotelReport from './HotelReport'   // HOSP-7c
import OnlineBooking from './OnlineBooking'
import useAuthStore from '../../store/authStore'

const TABS = [['overview', 'Overview'], ['guests', 'Rooms and guests'], ['rooms', 'Rooms and prices'], ['settings', 'Settings'], ['online', 'Online booking'], ['accounts', 'Payment accounts'], ['report', 'Reports']]

export default function HospitalityModule() {
  const [overview, setOverview] = useState(null)
  const [properties, setProperties] = useState([])
  const [propertyId, setPropertyId] = useState('')
  const [tab, setTab] = useState('overview')
  const [wizard, setWizard] = useState(false)
  const [boardFilter, setBoardFilter] = useState('all')
  const [boardUnit, setBoardUnit] = useState('')
  const [err, setErr] = useState('')
  const isMobile = useIsMobile()
  const pad = { padding: isMobile ? 16 : 28, fontFamily: ds.fontDm }

  const load = useCallback(() => {
    Promise.all([getOverview(), getProperties()])
      .then(([o, p]) => { setOverview(o); setProperties(p); setPropertyId((cur) => cur || p[0]?.id || ''); setWizard(false) })
      .catch((e) => setErr(hospError(e)))
  }, [])
  useEffect(() => { load() }, [load])

  if (err) return <div style={pad}><div style={errBox} role="alert">{err}</div></div>
  if (!overview) return <div style={{ ...pad, color: ds.gray }}>Loading…</div>

  const canManage = !!overview.can_manage
  const property = properties.find((p) => p.id === propertyId) || null

  if (wizard || (properties.length === 0 && !overview.onboarding?.completed)) {
    return (
      <div style={pad}>
        {canManage
          ? <HospitalityOnboarding onDone={load} />
          : <div style={card}>Your property has not been set up yet. Ask the owner or a manager to finish the set-up.</div>}
      </div>
    )
  }

  return (
    <div style={pad}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 16 }}>
        <h1 style={{ margin: 0, fontSize: 22, color: ds.dark }}>{property ? property.name : 'Hotel and shortlets'}</h1>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          {properties.length > 1 && (
            <select aria-label="Property" value={propertyId} onChange={(e) => setPropertyId(e.target.value)}
              style={{ minHeight: 42, borderRadius: 10, border: `1.5px solid ${ds.border}`, padding: '0 12px', fontSize: 14 }}>
              {properties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>)}
          {canManage && <button type="button" style={btnG} onClick={() => setWizard(true)}>Add a property</button>}
        </div>
      </div>

      <div role="tablist" style={{ display: 'flex', gap: 6, marginBottom: 16, flexWrap: 'wrap' }}>
        {TABS.map(([id, label]) => (
          (id !== 'report' || canManage) && <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => { setTab(id); if (id === 'guests') { setBoardFilter('all'); setBoardUnit('') } }}
            style={{ ...pill(tab === id) }}>{label}</button>))}
      </div>

      {!property && <div style={card}>No property yet. {canManage ? 'Use “Add a property” to start.' : ''}</div>}

      {property && tab === 'overview' && (
        <div style={{ display: 'grid', gap: 16 }}>
          <div style={card}>
            <div style={{ color: ds.gray, fontSize: 13.5 }}>{property.kind === 'hotel' ? 'Hotel' : 'Shortlet'}{property.city ? ` · ${property.city}` : ''}</div>
            <div style={{ color: ds.dark, marginTop: 4 }}>{property.address || 'No address added yet.'}</div>
          </div>
          <HospitalityDashboard key={property.id} property={property} onGo={(f, unit) => { setBoardFilter(f); setBoardUnit(unit || ''); setTab('guests') }} />
        </div>
      )}
      {property && tab === 'guests' && <RoomsBoard key={`${property.id}-${boardFilter}-${boardUnit}`} property={property} initialFilter={boardFilter} initialUnit={boardUnit}
        canManage={canManage} canAct={canManage || useAuthStore.getState().hasPermission('front_desk')} />}
      {property && tab === 'rooms' && <HospitalityRooms key={property.id} property={property} canManage={canManage} />}
      {property && tab === 'settings' && <HospitalitySettings key={property.id} property={property} canManage={canManage} />}
      {property && tab === 'report' && canManage && <HotelReport key={property.id} property={property} />}
      {property && tab === 'online' && <OnlineBooking key={property.id} property={property} canManage={canManage} />}
      {property && tab === 'accounts' && <HospitalityAccounts key={property.id} property={property} canManage={canManage} />}
    </div>
  )
}

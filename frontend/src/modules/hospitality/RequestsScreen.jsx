/**
 * frontend/src/modules/hospitality/RequestsScreen.jsx
 * REQ-ONE-1 - Reservations → Requests is one screen with two views: "Open now" (the live board) and "History" (the full log with paging).
 * It replaces the separate Requests and All requests tabs.
 */
import { useState } from 'react'
import { ds } from '../../utils/ds'
import RequestsTab from './RequestsTab'
import AllRequests from './AllRequests'

const VIEWS = [['open', 'Open now'], ['history', 'History']]

export default function RequestsScreen({ property, canAct = true, refreshKey, onChanged }) {
  const [view, setView] = useState('open')
  return (
    <div>
      <div role="tablist" aria-label="Requests view" style={{ display: 'inline-flex', gap: 2, padding: 3, margin: '14px 14px 0', background: '#EEF0F4', borderRadius: 12 }}>
        {VIEWS.map(([k, t]) => (
          <button key={k} type="button" role="tab" aria-selected={view === k} onClick={() => setView(k)}
            style={{ minHeight: 40, padding: '0 18px', border: 0, borderRadius: 9, background: view === k ? '#fff' : 'transparent', boxShadow: view === k ? '0 1px 2px rgba(16,24,40,.15)' : 'none', fontFamily: ds.fontDm, fontSize: 14, fontWeight: 700, color: view === k ? ds.dark : ds.gray, cursor: 'pointer' }}>{t}</button>))}
      </div>
      {view === 'open'
        ? <RequestsTab property={property} canAct={canAct} refreshKey={refreshKey} onChanged={onChanged} />
        : <AllRequests property={property} canAct={canAct} refreshKey={refreshKey} onChanged={onChanged} />}
    </div>
  )
}

/**
 * frontend/src/modules/hospitality/GuestRequests.jsx
 * HOSP-9b / ROOM-REQ-1 - requests guests made from the QR code in their room, waiting for staff.
 * scope "desk" (Reservations → Today): a short panel - the newest few and a button to the Requests tab, so a busy hotel's Today page is not buried.
 * scope "housekeeping": towels, a clean room and so on for housekeeping, in full. Nothing here is charged.
 */
import { useHotelHas } from '../../utils/hotelPlan'
import { useCallback, useEffect, useState } from 'react'
import { ds } from '../../utils/ds'
import { card, btnP, btnG, disabled } from '../inventory/stockUi'
import { getGuestRequests, confirmGuestRequest, hospError } from '../../services/hospitality.service'
import RequestCard, { PayChip } from './RequestCard'
import { peek, ago } from './requestsLogic'

const tap = { minHeight: 44 }

function useOpenRequests(property, scope, signal) {
  const [list, setList] = useState(null)
  const load = useCallback(() => { getGuestRequests(property.id, scope).then(setList).catch(() => setList([])) }, [property.id, scope])
  useEffect(() => { load(); const t = setInterval(() => { if (document.visibilityState === 'visible') load() }, signal === undefined ? 15000 : 60000); return () => clearInterval(t) }, [load, signal])
  return [list, load]
}

function DeskPanel({ property, setErr, onChanged, signal, onSeeAll }) {
  const [list, load] = useOpenRequests(property, 'desk', signal)
  const [busy, setBusy] = useState('')
  if (!list || list.length === 0) return null
  const { shown, more } = peek(list, 3)
  const accept = async (id) => { setBusy(id); setErr(''); try { await confirmGuestRequest(id); load(); if (onChanged) onChanged() } catch (e) { setErr(hospError(e)) } finally { setBusy('') } }
  const waiting = list.filter((r) => r.status === 'waiting').length
  return (
    <div style={{ ...card, padding: 14, borderColor: ds.accent }} aria-live="polite">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
        <div style={{ fontWeight: 800 }}>Guest requests ({list.length}){waiting > 0 && <span style={{ color: ds.gray, fontWeight: 600, fontSize: 14 }}> · {waiting} new</span>}</div>
        {onSeeAll && <button type="button" style={{ ...btnG, ...tap }} onClick={onSeeAll}>See all requests</button>}
      </div>
      <div style={{ display: 'grid', gap: 8 }}>
        {shown.map((r) => (
          <div key={r.id} style={{ border: `1px solid ${ds.border}`, borderRadius: 10, padding: '8px 12px', display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <div style={{ flex: 1, minWidth: 180 }}>
              <strong>Room {r.room} · {r.title}</strong>
              <div style={{ color: ds.gray, fontSize: 13 }}>{r.guest_name} · {r.status === 'confirmed' ? 'Accepted · ' : ''}{ago(r.created_at)}</div>
            </div>
            <PayChip r={r} />
            {r.status === 'waiting' && <button type="button" style={disabled({ ...btnP, ...tap }, busy === r.id)} disabled={busy === r.id} onClick={() => accept(r.id)}>Accept</button>}
            {onSeeAll && r.status !== 'waiting' && <button type="button" style={{ ...btnG, ...tap }} onClick={onSeeAll}>Open</button>}
          </div>))}
      </div>
      {more > 0 && onSeeAll && <button type="button" style={{ ...btnG, ...tap, marginTop: 8, width: '100%' }} onClick={onSeeAll}>{more} more waiting. See all</button>}
    </div>
  )
}

function FullList({ property, scope, setErr, onChanged, signal }) {
  const [list, load] = useOpenRequests(property, scope, signal)
  if (!list || list.length === 0) return null
  return (
    <div style={{ ...card, padding: 14, borderColor: ds.accent }} aria-live="polite">
      <div style={{ fontWeight: 800, marginBottom: 8 }}>Guest requests for housekeeping ({list.length})</div>
      <div style={{ display: 'grid', gap: 10 }}>
        {list.map((r) => <RequestCard key={r.id} r={r} setErr={setErr} onChanged={() => { load(); if (onChanged) onChanged() }} />)}
      </div>
    </div>
  )
}

// PLAN-HOTEL-1: guest QR ordering and requests are not in every hotel plan
export default function GuestRequests(props) {
  const on = useHotelHas('hotel_guest_qr')
  if (!on) return null
  return props.scope === 'desk' ? <DeskPanel {...props} /> : <FullList {...props} />
}

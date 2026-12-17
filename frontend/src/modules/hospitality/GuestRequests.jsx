/**
 * frontend/src/modules/hospitality/GuestRequests.jsx
 * HOSP-9b - requests guests made from the QR code in their room, waiting for staff.
 * scope "desk": hotel services (laundry, car wash, ...) for the front desk; "Done" adds the price to the guest's room bill.
 * scope "housekeeping": towels, a clean room and so on for housekeeping. Nothing here is charged.
 */
import { useHotelHas } from '../../utils/hotelPlan'
import { useCallback, useEffect, useState } from 'react'
import { ds } from '../../utils/ds'
import { card, lab, inp, btnP, btnG, btnDanger, disabled, naira } from '../inventory/stockUi'
import { getGuestRequests, confirmGuestRequest, declineGuestRequest, doneGuestRequest, hospError, toKobo, toNaira } from '../../services/hospitality.service'

const tap = { minHeight: 44 }
const money = (k) => naira(toNaira(k))
const ago = (iso) => { if (!iso) return ''; const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000)); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.floor(m / 60)} h ago` }

function GuestRequestsOpen({ property, scope, setErr, onChanged, signal }) {
  const [list, setList] = useState(null)
  const [busy, setBusy] = useState('')
  const [declining, setDeclining] = useState('')
  const [reason, setReason] = useState('')
  const [amount, setAmount] = useState({})
  const load = useCallback(() => { getGuestRequests(property.id, scope).then(setList).catch(() => setList([])) }, [property.id, scope])
  useEffect(() => { load(); const t = setInterval(() => { if (document.visibilityState === 'visible') load() }, signal === undefined ? 15000 : 60000); return () => clearInterval(t) }, [load, signal])
  const act = async (id, fn) => {
    setBusy(id); setErr('')
    try { await fn(); setDeclining(''); setReason(''); load(); if (onChanged) onChanged() } catch (e) { setErr(hospError(e)) } finally { setBusy('') }
  }
  if (!list || list.length === 0) return null
  const desk = scope === 'desk'
  return (
    <div style={{ ...card, padding: 14, borderColor: ds.accent }} aria-live="polite">
      <div style={{ fontWeight: 800, marginBottom: 8 }}>{desk ? 'Guest service requests' : 'Guest requests for housekeeping'} ({list.length})</div>
      <div style={{ display: 'grid', gap: 10 }}>
        {list.map((r) => (
          <div key={r.id} style={{ border: `1px solid ${ds.border}`, borderRadius: 10, padding: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
              <strong>Room {r.room} · {r.title}</strong><span style={{ color: ds.gray, fontSize: 13 }}>{r.status === 'confirmed' ? 'Accepted · ' : ''}{ago(r.created_at)}</span>
            </div>
            <div style={{ color: ds.gray, fontSize: 14 }}>{r.guest_name}{r.option ? ` · ${r.option}` : ''}{r.plate ? ` · car ${r.plate}` : ''}{r.pickup ? ` · ${r.pickup}` : ''}</div>
            {r.lines.length > 0 && <ul style={{ margin: '6px 0', paddingLeft: 18 }}>{r.lines.map((l, i) => <li key={i}>{l.quantity} × {l.name}</li>)}</ul>}
            {r.note && <div style={{ color: ds.gray, fontSize: 14 }}>Note: {r.note}</div>}
            {desk && <div style={{ fontSize: 14, margin: '6px 0' }}>{r.on_request ? 'Price on request' : `${money(r.total_kobo)} to add to the room bill`}</div>}
            {declining === r.id ? (
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <input style={{ flex: 1, minWidth: 180, ...tap, border: `1px solid ${ds.border}`, borderRadius: 8, padding: '0 10px' }} aria-label="Reason for the guest" placeholder="Reason the guest will see (optional)" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
                <button type="button" style={{ ...btnDanger, ...tap }} disabled={busy === r.id} onClick={() => act(r.id, () => declineGuestRequest(r.id, reason.trim()))}>Decline</button>
                <button type="button" style={{ ...btnG, ...tap }} onClick={() => setDeclining('')}>Back</button>
              </div>
            ) : (
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'end' }}>
                {r.status === 'waiting' && <button type="button" style={disabled({ ...btnG, ...tap }, busy === r.id)} disabled={busy === r.id} onClick={() => act(r.id, () => confirmGuestRequest(r.id))}>Accept</button>}
                {desk && r.on_request && (
                  <div><label style={lab} htmlFor={`am-${r.id}`}>Price (₦)</label>
                    <input id={`am-${r.id}`} inputMode="decimal" style={{ ...inp, ...tap, width: 120 }} value={amount[r.id] || ''} onChange={(e) => setAmount({ ...amount, [r.id]: e.target.value.replace(/[^\d.]/g, '') })} /></div>)}
                <button type="button" style={disabled({ ...btnP, ...tap }, busy === r.id)} disabled={busy === r.id}
                  onClick={() => act(r.id, () => doneGuestRequest(r.id, desk && r.on_request ? toKobo(amount[r.id] || 0) : null))}>{desk && (r.on_request || r.total_kobo > 0) ? 'Done, add to bill' : 'Done'}</button>
                <button type="button" style={{ ...btnG, ...tap }} onClick={() => setDeclining(r.id)}>Decline</button>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

// PLAN-HOTEL-1: guest QR ordering and requests are not in every hotel plan
export default function GuestRequests(props) {
  return useHotelHas('hotel_guest_qr') ? <GuestRequestsOpen {...props} /> : null
}

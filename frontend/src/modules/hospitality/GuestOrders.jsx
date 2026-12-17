/**
 * frontend/src/modules/hospitality/GuestOrders.jsx
 * HOSP-3k - orders guests placed from the QR code in their room, waiting for staff. One tap sends the order to the kitchen or bar
 * (charged to the room, or recorded as paid if the guest paid online); decline gives the guest a reason (and refunds an online payment).
 */
import { useHotelHas } from '../../utils/hotelPlan'
import { useCallback, useEffect, useState } from 'react'
import { ds } from '../../utils/ds'
import { card, btnP, btnG, btnDanger, disabled, naira } from '../inventory/stockUi'
import { getGuestOrders, confirmGuestOrder, declineGuestOrder, hospError, toNaira } from '../../services/hospitality.service'

const tap = { minHeight: 44 }
const PAY = { room: 'Charge to room', paystack: 'Paid online', table: 'Pays at the table', counter: 'Pays at the counter' }
const money = (k) => naira(toNaira(k))
const ago = (iso) => { if (!iso) return ''; const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000)); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.floor(m / 60)} h ago` }

function GuestOrdersOpen({ property, setErr, onChanged, signal }) {
  const [list, setList] = useState(null)
  const [busy, setBusy] = useState('')
  const [declining, setDeclining] = useState('')
  const [reason, setReason] = useState('')
  const load = useCallback(() => { getGuestOrders(property.id).then(setList).catch(() => setList([])) }, [property.id])
  useEffect(() => { load(); const t = setInterval(() => { if (document.visibilityState === 'visible') load() }, signal === undefined ? 15000 : 60000); return () => clearInterval(t) }, [load, signal])
  const act = async (id, fn) => {
    setBusy(id); setErr('')
    try { await fn(); setDeclining(''); setReason(''); load(); if (onChanged) onChanged() } catch (e) { setErr(hospError(e)) } finally { setBusy('') }
  }
  if (!list || list.length === 0) return null
  return (
    <div style={{ ...card, padding: 14, borderColor: ds.accent }} aria-live="polite">
      <div style={{ fontWeight: 800, marginBottom: 8 }}>Guest orders waiting ({list.length})</div>
      <div style={{ display: 'grid', gap: 10 }}>
        {list.map((o) => (
          <div key={o.id} style={{ border: `1px solid ${ds.border}`, borderRadius: 10, padding: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
              <strong>{o.source === 'table' ? o.table : `Room ${o.room}`}{o.guest_name ? ` · ${o.guest_name}` : ''}</strong><span style={{ color: ds.gray, fontSize: 13 }}>{ago(o.created_at)}</span>
            </div>
            <ul style={{ margin: '6px 0', paddingLeft: 18 }}>{o.lines.map((l, i) => <li key={i}>{l.quantity} × {l.name}{l.note ? ` (${l.note})` : ''}</li>)}</ul>
            {o.note && <div style={{ color: ds.gray, fontSize: 14 }}>Note: {o.note}</div>}
            <div style={{ fontSize: 14, margin: '6px 0' }}>{money(o.total_kobo)} · {PAY[o.pay] || 'Charge to room'}</div>
            {declining === o.id ? (
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <input style={{ flex: 1, minWidth: 180, ...tap, border: `1px solid ${ds.border}`, borderRadius: 8, padding: '0 10px' }} aria-label="Reason for the guest" placeholder="Reason the guest will see (optional)" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
                <button type="button" style={{ ...btnDanger, ...tap }} disabled={busy === o.id} onClick={() => act(o.id, () => declineGuestOrder(o.id, reason.trim()))}>Decline order</button>
                <button type="button" style={{ ...btnG, ...tap }} onClick={() => setDeclining('')}>Back</button>
              </div>
            ) : (
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button type="button" style={disabled({ ...btnP, ...tap }, busy === o.id)} disabled={busy === o.id} onClick={() => act(o.id, () => confirmGuestOrder(o.id))}>Confirm and send</button>
                <button type="button" style={{ ...btnG, ...tap }} onClick={() => setDeclining(o.id)}>Decline</button>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

// PLAN-HOTEL-1: guest QR ordering and requests are not in every hotel plan
export default function GuestOrders(props) {
  return useHotelHas('hotel_guest_qr') ? <GuestOrdersOpen {...props} /> : null
}

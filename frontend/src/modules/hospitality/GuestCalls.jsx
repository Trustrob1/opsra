/**
 * frontend/src/modules/hospitality/GuestCalls.jsx
 * HOSP-9c - one-tap calls from guests: "call a waiter" and "ask for the bill" from a restaurant table (scope restaurant),
 * "ask reception to get in touch" from a room (scope reception). Tap Done when handled. Nothing is charged here.
 */
import { useHotelHas } from '../../utils/hotelPlan'
import { useCallback, useEffect, useState } from 'react'
import { ds } from '../../utils/ds'
import { card, btnP, disabled } from '../inventory/stockUi'
import { getGuestCalls, doneGuestCall, hospError } from '../../services/hospitality.service'

const ago = (iso) => { if (!iso) return ''; const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000)); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.floor(m / 60)} h ago` }

function GuestCallsOpen({ property, scope, setErr, signal, style }) {
  const [list, setList] = useState(null)
  const [busy, setBusy] = useState('')
  const load = useCallback(() => { getGuestCalls(property.id, scope).then(setList).catch(() => setList([])) }, [property.id, scope])
  useEffect(() => { load(); const t = setInterval(() => { if (document.visibilityState === 'visible') load() }, signal === undefined ? 10000 : 60000); return () => clearInterval(t) }, [load, signal])
  const done = async (id) => {
    setBusy(id); setErr('')
    try { await doneGuestCall(id); load() } catch (e) { setErr(hospError(e)) } finally { setBusy('') }
  }
  if (!list || list.length === 0) return null
  return (
    <div style={{ ...card, padding: 14, borderColor: ds.accent, ...style }} aria-live="polite">
      <div style={{ fontWeight: 800, marginBottom: 8 }}>{scope === 'reception' ? 'Guests asking reception' : 'Tables calling'} ({list.length})</div>
      <div style={{ display: 'grid', gap: 8 }}>
        {list.map((c) => (
          <div key={c.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'center', flexWrap: 'wrap', border: `1px solid ${ds.border}`, borderRadius: 10, padding: '10px 12px' }}>
            <div>
              <strong>{c.where}</strong> · {c.kind === 'reception' ? 'wants reception to get in touch' : c.label.toLowerCase()}
              <div style={{ color: ds.gray, fontSize: 13.5 }}>{[c.guest_name, c.message, ago(c.created_at)].filter(Boolean).join(' · ')}</div>
            </div>
            <button type="button" style={disabled({ ...btnP, minHeight: 44 }, busy === c.id)} disabled={busy === c.id} onClick={() => done(c.id)}>Done</button>
          </div>))}
      </div>
    </div>
  )
}

// PLAN-HOTEL-1: guest QR ordering and requests are not in every hotel plan
export default function GuestCalls(props) {
  return useHotelHas('hotel_guest_qr') ? <GuestCallsOpen {...props} /> : null
}

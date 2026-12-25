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
    <div style={{ ...card, padding: '8px 12px', borderColor: ds.accent, display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', maxHeight: 120, overflowY: 'auto', ...style }} aria-live="polite">
      <strong style={{ marginRight: 4 }}>{scope === 'reception' ? 'Guests asking reception' : 'Tables calling'} ({list.length})</strong>
      {list.map((c) => (
        <div key={c.id} style={{ display: 'flex', gap: 10, alignItems: 'center', border: `1px solid ${ds.border}`, borderRadius: 10, padding: '4px 4px 4px 12px', fontSize: 14 }}>
          <span><strong>{c.where}</strong> · {c.kind === 'reception' ? 'wants reception to get in touch' : c.label.toLowerCase()}
            <span style={{ color: ds.gray }}> · {[c.guest_name, c.message, ago(c.created_at)].filter(Boolean).join(' · ')}</span></span>
          <button type="button" style={disabled({ ...btnP, minHeight: 36, flex: 'none' }, busy === c.id)} disabled={busy === c.id} onClick={() => done(c.id)}>Done</button>
        </div>))}
    </div>
  )
}

// PLAN-HOTEL-1: guest QR ordering and requests are not in every hotel plan
export default function GuestCalls(props) {
  return useHotelHas('hotel_guest_qr') ? <GuestCallsOpen {...props} /> : null
}

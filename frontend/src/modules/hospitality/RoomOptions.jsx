/**
 * frontend/src/modules/hospitality/RoomOptions.jsx
 * BOOKING-MOVE-1 - the rooms a booking can go to, for its dates or for new ones. A room of the same type moves on one tap.
 * Another type first shows what happens to the bill: charge the new rate (default) or keep the current price.
 */
import { useState } from 'react'
import { X } from 'lucide-react'
import { ds } from '../../utils/ds'
import { btnP, btnG, disabled, nairaShort } from '../inventory/stockUi'
import { toNaira } from '../../services/hospitality.service'
import Ic from './BtnIcon'
import { roomLabel } from './roomName'

const money = (kobo) => nairaShort(toNaira(kobo))
const NOT_READY = ['dirty', 'cleaning', 'inspect']

export default function RoomOptions({ data, busy, withDates, paidKobo, owingKobo = 0, addTonight, onMove }) {
  const [pick, setPick] = useState(null)
  const [keep, setKeep] = useState(false)
  if (!data.rooms.length) return <p style={{ margin: 0, color: ds.gray }}>No other room is free for these dates.</p>
  const groups = [...new Set(data.rooms.map((u) => u.type_name))]
  const total = pick && (keep ? pick.keep_total_kobo : pick.new_total_kobo)
  const diff = pick ? total - data.current_total_kobo : 0
  const back = pick && paidKobo > total ? paidKobo - total : 0
  const collect = Math.max(0, owingKobo + diff)                // MOVE-GUARD-1
  const action = addTonight ? 'Add tonight and move' : diff > 0 ? `Move and charge ${money(diff)} more` : `Move to ${roomLabel(pick?.number)}${withDates ? ' and save dates' : ''}`

  return (
    <div style={{ display: 'grid', gap: 10 }}>
      {groups.map((name) => {
        const rooms = data.rooms.filter((u) => u.type_name === name)
        const { same_type: same, new_total_kobo: price } = rooms[0]
        return (
          <div key={name}>
            <div style={{ fontSize: 13.5, color: ds.gray, marginBottom: 6 }}>
              <b style={{ color: ds.dark }}>{name}</b>{same ? ' · same type' : ''} · bill {money(price)}
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {rooms.map((u) => (
                <button key={u.unit_id} type="button" disabled={busy} aria-pressed={pick?.unit_id === u.unit_id}
                  style={{ ...btnG, ...(pick?.unit_id === u.unit_id ? { borderColor: ds.teal, background: ds.mint } : {}) }}
                  onClick={() => { if (u.same_type && !addTonight) { onMove(u.unit_id, false) } else { setPick(u); setKeep(false) } }}>
                  {u.number}{NOT_READY.includes(u.hk_status) && <span style={{ fontWeight: 400, fontSize: 12, color: '#8A5A00' }}> · not cleaned yet</span>}
                </button>))}
            </div>
          </div>)
      })}
      {/* BOOKING-MOVE-1b: a sheet fixed to the bottom of the booking panel, so the choice shows without scrolling past the room list */}
      {pick && (
        <div role="group" aria-label={`Price for ${roomLabel(pick.number)}`} style={{ position: 'fixed', right: 0, bottom: 0, width: 'min(480px, 100%)', boxSizing: 'border-box', zIndex: 5, background: '#fff', borderTop: `3px solid ${ds.teal}`, borderRadius: '16px 16px 0 0', padding: '12px 20px 16px', display: 'grid', gap: 8, maxHeight: '75vh', overflowY: 'auto', boxShadow: '0 -8px 28px rgba(15,27,45,.22)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <b style={{ color: ds.dark }}>{roomLabel(pick.number)} · {pick.type_name}</b>
            <button type="button" aria-label="Close price choice" onClick={() => setPick(null)} style={{ ...btnG, minWidth: 36, minHeight: 36, padding: 0, justifyContent: 'center' }}><X size={16} /></button>
          </div>
          {!addTonight && [[false, 'Charge the new rate', pick.new_total_kobo, 'Nights already slept keep their price.'],
            [true, withDates ? 'Keep the old room’s rate' : 'Keep the current price', pick.keep_total_kobo, 'For a free upgrade, or when the move is the hotel’s fault.']].map(([value, label, amount, hint]) => (
            <label key={label} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', cursor: 'pointer' }}>
              <input type="radio" name="move-price" checked={keep === value} onChange={() => setKeep(value)} style={{ marginTop: 3 }} />
              <span style={{ flex: 1 }}><span style={{ color: ds.dark, fontWeight: 600 }}>{label}</span><span style={{ display: 'block', color: ds.gray, fontSize: 13 }}>{hint}</span></span>
              <b style={{ color: ds.dark }}>{money(amount)}</b>
            </label>))}
          <div style={{ fontSize: 14, color: ds.dark }}>
            {addTonight && <b style={{ display: 'block' }}>Tonight costs {money(diff)}. {collect > 0 ? `Collect ${money(collect)}.` : 'Already paid for.'}</b>}
            {diff === 0 ? 'The bill stays the same.' : `The room charge goes from ${money(data.current_total_kobo)} to ${money(total)} (${money(Math.abs(diff))} ${diff > 0 ? 'more' : 'less'}).`}
            {back > 0 && <b style={{ display: 'block', color: '#9B1C1C' }}>The guest will have paid {money(back)} too much. A manager can refund it on the bill.</b>}
          </div>
          <div><button type="button" style={disabled(btnP, busy)} disabled={busy} onClick={() => onMove(pick.unit_id, keep)}><Ic n="move" />{action}</button></div>
        </div>)}
      {pick && <div aria-hidden="true" style={{ height: 300 }} />}{/* lets the last rooms scroll clear of the sheet */}
      {!pick && !addTonight && data.rooms.some((u) => u.same_type) && <div style={{ fontSize: 13, color: ds.gray }}>Tap a room of the same type to move{withDates ? ' and save the dates' : ''} straight away.</div>}
    </div>
  )
}

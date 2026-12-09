/**
 * frontend/src/modules/hospitality/RoomOptions.jsx
 * BOOKING-MOVE-1 - the rooms a booking can go to, for its dates or for new ones. A room of the same type moves on one tap.
 * Another type first shows what happens to the bill: charge the new rate (default) or keep the current price.
 */
import { useState } from 'react'
import { ds } from '../../utils/ds'
import { btnP, btnG, disabled, nairaShort } from '../inventory/stockUi'
import { toNaira } from '../../services/hospitality.service'
import Ic from './BtnIcon'

const money = (kobo) => nairaShort(toNaira(kobo))
const NOT_READY = ['dirty', 'cleaning', 'inspect']

export default function RoomOptions({ data, busy, withDates, paidKobo, onMove }) {
  const [pick, setPick] = useState(null)
  const [keep, setKeep] = useState(false)
  if (!data.rooms.length) return <p style={{ margin: 0, color: ds.gray }}>No other room is free for these dates.</p>
  const groups = [...new Set(data.rooms.map((u) => u.type_name))]
  const total = pick && (keep ? pick.keep_total_kobo : pick.new_total_kobo)
  const diff = pick ? total - data.current_total_kobo : 0
  const back = pick && paidKobo > total ? paidKobo - total : 0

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
                  onClick={() => { if (u.same_type) { onMove(u.unit_id, false) } else { setPick(u); setKeep(false) } }}>
                  {u.number}{NOT_READY.includes(u.hk_status) && <span style={{ fontWeight: 400, fontSize: 12, color: '#8A5A00' }}> · not cleaned yet</span>}
                </button>))}
            </div>
          </div>)
      })}
      {pick && (
        <div style={{ border: `1.5px solid ${ds.teal}`, borderRadius: 10, padding: 12, display: 'grid', gap: 8 }}>
          <b style={{ color: ds.dark }}>Room {pick.number} · {pick.type_name}</b>
          {[[false, 'Charge the new rate', pick.new_total_kobo, 'Nights already slept keep their price.'],
            [true, withDates ? 'Keep the old room’s rate' : 'Keep the current price', pick.keep_total_kobo, 'For a free upgrade, or when the move is the hotel’s fault.']].map(([value, label, amount, hint]) => (
            <label key={label} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', cursor: 'pointer' }}>
              <input type="radio" name="move-price" checked={keep === value} onChange={() => setKeep(value)} style={{ marginTop: 3 }} />
              <span style={{ flex: 1 }}><span style={{ color: ds.dark, fontWeight: 600 }}>{label}</span><span style={{ display: 'block', color: ds.gray, fontSize: 13 }}>{hint}</span></span>
              <b style={{ color: ds.dark }}>{money(amount)}</b>
            </label>))}
          <div style={{ fontSize: 14, color: ds.dark }}>
            {diff === 0 ? 'The bill stays the same.' : `The room charge goes from ${money(data.current_total_kobo)} to ${money(total)} (${money(Math.abs(diff))} ${diff > 0 ? 'more' : 'less'}).`}
            {back > 0 && <b style={{ display: 'block', color: '#9B1C1C' }}>The guest will have paid {money(back)} too much. A manager can refund it on the bill.</b>}
          </div>
          <div><button type="button" style={disabled(btnP, busy)} disabled={busy} onClick={() => onMove(pick.unit_id, keep)}><Ic n="move" />Move to room {pick.number}{withDates ? ' and save dates' : ''}</button></div>
        </div>)}
      {!pick && data.rooms.some((u) => u.same_type) && <div style={{ fontSize: 13, color: ds.gray }}>Tap a room of the same type to move{withDates ? ' and save the dates' : ''} straight away.</div>}
    </div>
  )
}

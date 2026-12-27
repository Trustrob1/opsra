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
import { roomLabel } from './roomName'

const money = (kobo) => nairaShort(toNaira(kobo))
const NOT_READY = ['dirty', 'cleaning', 'inspect']
const day = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
const Line = ({ label, amount, strong }) => (
  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, color: ds.dark, fontSize: strong ? 15.5 : 14, fontWeight: strong ? 700 : 400, ...(strong ? { borderTop: `1px solid ${ds.border}`, paddingTop: 6 } : {}) }}>
    <span>{label}</span><span style={{ whiteSpace: 'nowrap' }}>{money(amount)}</span>
  </div>)

export default function RoomOptions({ data, busy, withDates, paidKobo, owingKobo = 0, addTonight, fromRoom, phone, onMove }) {
  const [pick, setPick] = useState(null)
  const [keep, setKeep] = useState(false)
  if (!data.rooms.length) return <p style={{ margin: 0, color: ds.gray }}>No other room is free for these dates.</p>
  const groups = [...new Set(data.rooms.map((u) => u.type_name))]
  const total = pick && (keep ? pick.keep_total_kobo : pick.new_total_kobo)
  const diff = pick ? total - data.current_total_kobo : 0
  const back = pick && paidKobo > total ? paidKobo - total : 0
  const collect = Math.max(0, owingKobo + diff)                // MOVE-GUARD-1
  const added = pick?.added
  const pastNights = added?.past_nights || 0                   // MOVE-GUARD-2: an overdue guest's unbilled nights
  const action = addTonight ? `Add ${pastNights ? 'nights' : 'tonight'} and move to ${roomLabel(pick?.number)}` : diff > 0 ? `Move and charge ${money(diff)} more` : `Move to ${roomLabel(pick?.number)}${withDates ? ' and save dates' : ''}`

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
      {!pick && !addTonight && data.rooms.some((u) => u.same_type) && <div style={{ fontSize: 13, color: ds.gray }}>Tap a room of the same type to move{withDates ? ' and save the dates' : ''} straight away.</div>}
      {/* MOVE-GUARD-2: pinned to the bottom of the same window; the room list scrolls behind it */}
      {pick && (
        <div role="group" aria-label={`Price for ${roomLabel(pick.number)}`} style={{ position: 'sticky', bottom: phone ? -18 : -20, margin: phone ? '4px -14px -18px' : '4px -20px -20px', padding: phone ? '12px 14px 18px' : '12px 20px 20px', background: '#fff', borderTop: `1px solid ${ds.border}`, boxShadow: '0 -6px 16px rgba(15,27,45,.08)', display: 'grid', gap: 8 }}>
          {!addTonight && [[false, 'Charge the new rate', pick.new_total_kobo, 'Nights already slept keep their price.'],
            [true, withDates ? 'Keep the old room’s rate' : 'Keep the current price', pick.keep_total_kobo, 'For a free upgrade, or when the move is the hotel’s fault.']].map(([value, label, amount, hint]) => (
            <label key={label} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', cursor: 'pointer' }}>
              <input type="radio" name="move-price" checked={keep === value} onChange={() => setKeep(value)} style={{ marginTop: 3 }} />
              <span style={{ flex: 1 }}><span style={{ color: ds.dark, fontWeight: 600 }}>{label}</span><span style={{ display: 'block', color: ds.gray, fontSize: 13 }}>{hint}</span></span>
              <b style={{ color: ds.dark }}>{money(amount)}</b>
            </label>))}
          {addTonight && added ? (
            <>
              {pastNights > 0 && <Line label={`${pastNights} night${pastNights === 1 ? '' : 's'} not yet billed, ${day(added.past_from)}${pastNights > 1 ? ` to ${day(added.past_to)}` : ''}${fromRoom ? ` (${roomLabel(fromRoom)})` : ''}`} amount={added.past_kobo} />}
              <Line label={`Tonight (${roomLabel(pick.number)})`} amount={added.ahead_kobo} />
              <Line label="Added to the bill" amount={diff} strong />
              <b style={{ color: ds.dark, fontSize: 14 }}>{collect > 0 ? `Collect ${money(collect)}.` : 'Already paid for.'}</b>
            </>) : (
            <div style={{ fontSize: 14, color: ds.dark }}>
              {diff === 0 ? 'The bill stays the same.' : `The room charge goes from ${money(data.current_total_kobo)} to ${money(total)} (${money(Math.abs(diff))} ${diff > 0 ? 'more' : 'less'}).`}
              {back > 0 && <b style={{ display: 'block', color: '#9B1C1C' }}>The guest will have paid {money(back)} too much. A manager can refund it on the bill.</b>}
            </div>)}
          <div><button type="button" style={{ ...disabled(btnP, busy), width: '100%', justifyContent: 'center' }} disabled={busy} onClick={() => onMove(pick.unit_id, keep)}><Ic n="move" />{action}</button></div>
        </div>)}
    </div>
  )
}

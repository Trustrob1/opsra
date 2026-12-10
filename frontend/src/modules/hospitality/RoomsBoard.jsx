/**
 * frontend/src/modules/hospitality/RoomsBoard.jsx
 * HOSP-8a - "Rooms and guests": every room as a card (status, guest, stay, balance). Tap a room to see who is in it and open the booking.
 * Reads GET /hospitality/properties/{id}/board. A guest still checked in after the departure date is marked overdue.
 */
import { useCallback, useEffect, useState } from 'react'
import { pill } from './tabPill'
import { ds } from '../../utils/ds'
import { card, lab, btnP, nairaShort, errBox } from '../inventory/stockUi'
import { getBoard, hospError, toNaira, niceDay } from '../../services/hospitality.service'
import ReservationDetail from './ReservationDetail'
import { sourceLabel } from './sources'

const money = (k) => nairaShort(toNaira(k))
const STATUS = {
  occupied: ['Occupied', '#E3EDFF', '#1B4FB8'], arriving: ['Arriving', '#E4F5EA', '#1F7A44'], leaving: ['Leaving', '#FFF1DC', '#8A5300'],
  vacant: ['Vacant', '#EEF1F5', '#3D4B5E'], dirty: ['Dirty', '#FDE8E8', '#9B2C2C'], cleaning: ['Being cleaned', '#F0EAFE', '#5B3FB3'], out_of_service: ['Out of service', '#EEF1F5', '#3D4B5E'], overdue: ['Overdue', '#FDE8E8', '#9B2C2C'],
}
const shown = (room) => (room.guest?.overdue ? 'overdue' : room.status)     // past the departure date and still checked in
const FILTERS = [['all', 'All rooms'], ['occupied', 'Occupied'], ['arriving', 'Arriving today'], ['leaving', 'Due out'], ['vacant', 'Vacant'], ['dirty', 'Dirty'], ['owing', 'Owing money']]

const chip = (s) => { const [, bg, fg] = STATUS[s] || STATUS.vacant; return { borderRadius: 999, padding: '3px 10px', fontSize: 12, fontWeight: 700, background: bg, color: fg, whiteSpace: 'nowrap' } }
const partyText = (g) => `${g.adults} adult${g.adults === 1 ? '' : 's'}${g.children ? `, ${g.children} child${g.children === 1 ? '' : 'ren'}` : ''}`
const owes = (g) => !!g && g.status === 'checked_in' && (g.balance_kobo || 0) > 0
// Occupied = a guest is checked in, including one who is due out or overdue today
const inRoom = (r) => r.guest?.status === 'checked_in'
const keep = (r, f) => f === 'all' || (f === 'owing' ? owes(r.guest) : f === 'occupied' ? inRoom(r) : r.status === f)

function useBoard(property) {
  const [b, setB] = useState(null)
  const [err, setErr] = useState('')
  const load = useCallback(() => { getBoard(property.id).then((x) => { setB(x); setErr('') }).catch((e) => setErr(hospError(e))) }, [property.id])
  useEffect(() => { load(); const t = setInterval(load, 60000); return () => clearInterval(t) }, [load])
  return { b, err, load }
}

function Filters({ f, setF, counts }) {
  return (
    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
      {FILTERS.map(([k, l]) => <button key={k} type="button" aria-pressed={f === k} style={pill(f === k)} onClick={() => setF(k)}>{l}{counts[k] !== undefined ? ` · ${counts[k]}` : ''}</button>)}
    </div>
  )
}

function Detail({ room, onOpen }) {
  const g = room.guest
  const row = (a, b, c) => <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 14, color: ds.dark, fontWeight: c ? 700 : 400 }}><span style={{ color: c ? ds.dark : ds.gray }}>{a}</span><span>{b}</span></div>
  return (
    <aside style={{ ...card, display: 'grid', gap: 12, alignContent: 'start' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
        <div><div style={lab}>Room {room.number}{room.type ? ` · ${room.type}` : ''}</div>
          <div style={{ fontSize: 22, fontWeight: 700, color: ds.dark }}>{g ? g.name : STATUS[room.status][0]}</div>
          {g && <div style={{ color: ds.gray, fontSize: 14 }}>{partyText(g)}</div>}</div>
        <span style={{ ...chip(shown(room)), alignSelf: 'flex-start' }}>{STATUS[shown(room)][0]}</span>
      </div>
      {g ? (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
            {[['Check-in', niceDay(g.check_in)], ['Check-out', niceDay(g.check_out)], ['Nights', g.status === 'checked_in' ? `${g.nights} (night ${g.night_no})` : g.nights], ['Rate per night', money(g.rate_kobo)]].map(([a, b]) => (
              <div key={a} style={{ background: '#F6F8FB', borderRadius: 12, padding: 10 }}><div style={{ color: ds.gray, fontSize: 12 }}>{a}</div><div style={{ fontWeight: 700, color: ds.dark }}>{b}</div></div>))}
          </div>
          <div style={{ borderTop: `1px solid ${ds.border}`, paddingTop: 10, display: 'grid', gap: 6 }}>
            {g.overdue && <div role="status" style={{ color: '#9B2C2C', fontWeight: 700, fontSize: 14 }}>Overdue: was due to leave {niceDay(g.check_out)}</div>}
            {row('Phone', g.phone || 'Not added')}{row('Booked via', sourceLabel(g.source))}{row('ID checked', g.id_checked ? 'Yes' : 'No')}
            {g.charges_kobo !== null && <>{row('Charges so far', money(g.charges_kobo))}{row('Paid', money(g.paid_kobo))}{row('Balance', <b style={{ color: g.balance_kobo > 0 ? '#9B2C2C' : '#1F7A44' }}>{money(g.balance_kobo)}</b>, true)}</>}
          </div>
          {g.notes && <div style={{ background: '#FFF7E6', border: '1px solid #F0D9A4', borderRadius: 12, padding: 10, fontSize: 13.5, color: '#6B4E00' }}>{g.notes}</div>}
          <button type="button" style={btnP} onClick={() => onOpen(g.reservation_id)}>Open booking and bill</button>
        </>
      ) : <div style={{ color: ds.gray, fontSize: 14 }}>{room.status === 'vacant' ? 'Clean and ready.' : 'Nobody is in this room.'}</div>}
      {room.next && <div style={{ color: ds.gray, fontSize: 13.5 }}>Next: <b style={{ color: ds.dark }}>{room.next.name}</b>, {niceDay(room.next.check_in)} for {room.next.nights} night{room.next.nights === 1 ? '' : 's'}.</div>}
    </aside>
  )
}

export default function RoomsBoard({ property, canAct, canManage, initialFilter = 'all', initialUnit = '' }) {
  const { b, err, load } = useBoard(property)
  const [f, setF] = useState(initialFilter)
  const [sel, setSel] = useState(initialUnit)
  const [openId, setOpenId] = useState(null)
  if (err && !b) return <div style={errBox} role="alert">{err}</div>
  if (!b) return <div style={{ color: ds.gray }}>Loading…</div>
  const counts = { ...b.counts, occupied: b.rooms.filter(inRoom).length, owing: b.owing.count }
  const rooms = b.rooms.filter((r) => keep(r, f))
  const chosen = b.rooms.find((r) => r.unit_id === sel) || rooms[0] || b.rooms[0]
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      {err && <div role="alert" style={{ color: '#9B2C2C', fontSize: 14 }}>{err}</div>}
      <Filters f={f} setF={setF} counts={counts} />
      {rooms.length === 0 ? <div style={{ ...card, color: ds.gray }}>No rooms match this filter right now.</div> : (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-start' }}>
          <section style={{ flex: '999 1 480px', minWidth: 0, display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))', gap: 12 }}>
            {rooms.map((r) => {
              const on = chosen && chosen.unit_id === r.unit_id
              const g = r.guest
              return (
                <button key={r.unit_id} type="button" aria-pressed={on} onClick={() => setSel(r.unit_id)}
                  style={{ textAlign: 'left', display: 'flex', flexDirection: 'column', background: '#fff', borderRadius: 14, padding: 0, overflow: 'hidden', cursor: 'pointer', fontFamily: ds.fontDm, border: `2px solid ${on ? '#2467E3' : ds.border}`, boxShadow: on ? '0 0 0 3px #DCE8FD' : 'none' }}>
                  <span style={{ display: 'block', position: 'relative', width: '100%', height: 96, background: r.photo ? `#EEF1F5 url(${r.photo}) center / cover no-repeat` : 'linear-gradient(135deg, #EEF1F5, #DCE3EE)' }}>
                    <b style={{ position: 'absolute', left: 8, top: 8, background: 'rgba(255,255,255,0.94)', color: ds.dark, borderRadius: 999, padding: '2px 10px', fontSize: 15 }}>{r.number}</b>
                    <span style={{ position: 'absolute', right: 8, top: 8, ...chip(shown(r)) }}>{STATUS[shown(r)][0]}</span>
                  </span>
                  <span style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: '10px 12px 12px', width: '100%', boxSizing: 'border-box' }}>
                    <span style={{ fontSize: 12, color: ds.gray }}>{r.type}</span>
                    <span style={{ fontWeight: 700, color: ds.dark, fontSize: 15, minHeight: 20 }}>{g ? g.name : 'No guest'}</span>
                    {g && g.status === 'checked_in' && g.nights > 0 && <span aria-hidden="true" style={{ display: 'block', height: 6, borderRadius: 3, background: '#EEF1F5', overflow: 'hidden' }}><span style={{ display: 'block', height: '100%', width: `${Math.min(100, Math.round(100 * g.night_no / g.nights))}%`, background: '#2467E3' }} /></span>}
                    <span style={{ fontSize: 13, color: g?.overdue ? '#9B2C2C' : ds.gray, fontWeight: g?.overdue ? 700 : 400, minHeight: 18 }}>{g ? (g.overdue ? `Overdue: was due ${niceDay(g.check_out)}` : g.status === 'checked_in' ? `Night ${g.night_no} of ${g.nights}` : `${niceDay(g.check_in)} to ${niceDay(g.check_out)}`) : r.next ? `Next: ${niceDay(r.next.check_in)}` : ''}</span>
                    {g && g.balance_kobo !== null && <span style={{ fontSize: 13, display: 'flex', justifyContent: 'space-between', width: '100%' }}><span style={{ color: ds.gray }}>Balance</span><b style={{ color: g.balance_kobo > 0 ? '#9B2C2C' : '#1F7A44' }}>{money(g.balance_kobo)}</b></span>}
                  </span>
                </button>)
            })}
          </section>
          <div style={{ flex: '1 1 320px', maxWidth: 440, minWidth: 280 }}>{chosen && <Detail room={chosen} onOpen={setOpenId} />}</div>
        </div>)}
      {openId && <ReservationDetail key={openId} id={openId} canAct={canAct} canManage={canManage} onClose={() => setOpenId(null)} onChanged={load} />}
    </div>
  )
}

/**
 * frontend/src/modules/hospitality/RoomsBoard.jsx
 * HOSP-8a - "Rooms and guests": every room as a card (status, guest, stay, balance). Tap a room to see who is in it and open the booking.
 * Reads GET /hospitality/properties/{id}/board. A guest still checked in after the departure date is marked overdue.
 */
import Loading from '../../components/Loading'
import { useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { QuietTabs } from './toolbarUi'
import { HAIR } from './toolbarStyles'
import { useIsMobile } from '../../hooks/useIsMobile'
import { ds } from '../../utils/ds'
import { lab, btnP, nairaShort, errBox } from '../inventory/stockUi'
import { getBoard, hospError, markRoomClean, toNaira, niceDay } from '../../services/hospitality.service'
import { useHotelHas } from '../../utils/hotelPlan'
import ReservationDetail from './ReservationDetail'
import { sourceLabel } from './sources'
import { readScreen, writeScreen } from '../../utils/screenCache'   // RES-SPEED-1
import { isHours, clockText, dayText, hoursText } from './shortStayLogic'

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
  const [b, setB] = useState(() => readScreen(`res-rooms:${property.id}:${new Date().toDateString()}`))   // RES-SPEED-1
  const [err, setErr] = useState('')
  const load = useCallback(() => { getBoard(property.id).then((x) => { setB(x); setErr(''); writeScreen(`res-rooms:${property.id}:${new Date().toDateString()}`, x) }).catch((e) => setErr(hospError(e))) }, [property.id])
  useEffect(() => { load(); const t = setInterval(load, 60000); return () => clearInterval(t) }, [load])
  return { b, err, load }
}

// TOOLBAR-1: what a balance means in words, so money the hotel holds never reads as a minus figure
const balance = (k) => (k > 0 ? ['Owes', money(k), '#9B1C1C'] : k < 0 ? ['Money left', money(-k), '#136B3A'] : ['Balance', 'Paid', ds.gray])

// PLAN-HOTEL-2: a hotel without housekeeping in its plan marks a room clean from here
function MarkClean({ room, onDone }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const go = async () => {
    setBusy(true); setErr('')
    try { await markRoomClean(room.unit_id, 'Marked clean from the rooms board'); await onDone() } catch (e) { setErr(hospError(e)) } finally { setBusy(false) }
  }
  return (
    <>
      <button type="button" style={{ ...btnP, justifyContent: 'center', background: '#1F7A44', opacity: busy ? 0.6 : 1 }} disabled={busy} onClick={go}>{busy ? 'Saving…' : 'Mark room clean'}</button>
      {err && <div role="alert" style={{ color: '#9B2C2C', fontSize: 13.5 }}>{err}</div>}
    </>
  )
}

function Detail({ room, onOpen, inline, canClean, onCleaned }) {
  const g = room.guest
  const row = (a, b, c) => <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 14, color: ds.dark, fontWeight: c ? 700 : 400 }}><span style={{ color: c ? ds.dark : ds.gray }}>{a}</span><span>{b}</span></div>
  return (
    <aside style={{ display: 'grid', gap: 12, alignContent: 'start', padding: 16, ...(inline ? { background: '#F5F7FB', borderBottom: `1px solid ${HAIR}` } : {}) }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
        <div><div style={lab}>Room {room.number}{room.type ? ` · ${room.type}` : ''}</div>
          <div style={{ fontSize: 22, fontWeight: 700, color: ds.dark }}>{g ? g.name : STATUS[room.status][0]}</div>
          {g && <div style={{ color: ds.gray, fontSize: 14 }}>{partyText(g)}</div>}</div>
        <span style={{ ...chip(shown(room)), alignSelf: 'flex-start' }}>{STATUS[shown(room)][0]}</span>
      </div>
      {g && <button type="button" style={{ ...btnP, justifyContent: 'center' }} onClick={() => onOpen(g.reservation_id)}>Open booking and bill</button>}
      {canClean && ['dirty', 'cleaning', 'inspect'].includes(room.hk_status) && <MarkClean key={room.unit_id} room={room} onDone={onCleaned} />}
      {g ? (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
            {(isHours(g) ? [['Starts', clockText(g.start_at)], ['Ends', clockText(g.end_at)], ['Stay', `Short, ${hoursText(g)}`], ['Day', dayText(g.start_at)]] : [['Check-in', niceDay(g.check_in)], ['Check-out', g.open_ended ? 'No end date' : niceDay(g.check_out)], ['Nights', g.open_ended ? `Night ${g.night_no || 1}` : g.status === 'checked_in' ? `${g.nights} (night ${g.night_no})` : g.nights], ['Rate per night', money(g.rate_kobo)]]).map(([a, b]) => (
              <div key={a} style={{ background: '#F6F8FB', borderRadius: 12, padding: 10 }}><div style={{ color: ds.gray, fontSize: 12 }}>{a}</div><div style={{ fontWeight: 700, color: ds.dark }}>{b}</div></div>))}
          </div>
          <div style={{ borderTop: `1px solid ${ds.border}`, paddingTop: 10, display: 'grid', gap: 6 }}>
            {g.overdue && <div role="status" style={{ color: '#9B2C2C', fontWeight: 700, fontSize: 14 }}>{isHours(g) ? `Over time: ended ${clockText(g.end_at)}` : `Overdue: was due to leave ${niceDay(g.check_out)}`}</div>}
            {row('Phone', g.phone || 'Not added')}{row('Booked via', sourceLabel(g.source))}{row('ID checked', g.id_checked ? 'Yes' : 'No')}
            {g.charges_kobo !== null && <>{row('Charges so far', money(g.charges_kobo))}{row('Paid', money(g.paid_kobo))}{row(balance(g.balance_kobo)[0], <b style={{ color: balance(g.balance_kobo)[2] }}>{balance(g.balance_kobo)[1]}</b>, true)}</>}
          </div>
          {g.notes && <div style={{ background: '#FFF7E6', border: '1px solid #F0D9A4', borderRadius: 12, padding: 10, fontSize: 13.5, color: '#6B4E00' }}>{g.notes}</div>}
        </>
      ) : <div style={{ color: ds.gray, fontSize: 14 }}>{room.status === 'vacant' ? 'Clean and ready.' : 'Nobody is in this room.'}</div>}
      {room.next && <div style={{ color: ds.gray, fontSize: 13.5 }}>Next: <b style={{ color: ds.dark }}>{room.next.name}</b>, {isHours(room.next) ? `short stay ${dayText(room.next.start_at)}, ${clockText(room.next.start_at)}` : `${niceDay(room.next.check_in)} for ${room.next.nights} night${room.next.nights === 1 ? '' : 's'}`}.</div>}
    </aside>
  )
}

export default function RoomsBoard({ property, canAct, canManage, initialFilter = 'all', initialUnit = '', toolSlot, onUsage, onRebook }) {
  const phone = useIsMobile()
  const { b, err, load } = useBoard(property)
  const [f, setF] = useState(initialFilter)
  const [sel, setSel] = useState(initialUnit)
  const [openId, setOpenId] = useState(null)
  const hkOpen = useHotelHas('hotel_housekeeping')
  const canClean = !hkOpen && (canAct || canManage)
  useEffect(() => { if (b) onUsage?.(b.rooms.filter(inRoom).length, b.rooms.length) }, [b, onUsage])
  if (err && !b) return <div style={{ padding: 14 }}><div style={errBox} role="alert">{err}</div></div>
  if (!b) return <div style={{ padding: 18, color: ds.gray }}><Loading list /></div>
  const counts = { ...b.counts, occupied: b.rooms.filter(inRoom).length, owing: b.owing.count }
  const rooms = b.rooms.filter((r) => keep(r, f))
  const chosen = b.rooms.find((r) => r.unit_id === sel) || (phone ? null : rooms[0] || b.rooms[0])     // a phone opens a room only when tapped
  const tabs = FILTERS.map(([k, l]) => [k, l, counts[k]])
  return (
    <div>
      {err && <div role="alert" style={{ color: '#9B2C2C', fontSize: 14, padding: '8px 14px' }}>{err}</div>}
      {toolSlot && createPortal(<QuietTabs label="Show rooms" items={tabs} value={f} onChange={setF} />, toolSlot)}
      {rooms.length === 0 ? <div style={{ padding: 18, color: ds.gray }}>No rooms match this filter right now.</div> : phone ? (
        <div>
          {rooms.map((r) => {
            const g = r.guest
            const on = sel === r.unit_id
            const [word, sum, colour] = g && g.balance_kobo !== null ? balance(g.balance_kobo) : ['', '', ds.gray]
            return (
              <div key={r.unit_id}>
                <button type="button" aria-expanded={on} onClick={() => setSel(on ? '' : r.unit_id)} style={{ display: 'flex', gap: 12, alignItems: 'center', width: '100%', minHeight: 72, padding: '10px 12px', border: 0, borderBottom: `1px solid ${HAIR}`, background: on ? '#F5F7FB' : 'none', cursor: 'pointer', fontFamily: ds.fontDm, textAlign: 'left', color: ds.dark }}>
                  <span aria-hidden="true" style={{ width: 52, height: 52, flex: 'none', borderRadius: 10, background: r.photo ? `#EEF1F5 url(${r.photo}) center / cover no-repeat` : 'linear-gradient(135deg, #EEF1F5, #DCE3EE)' }} />
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <b style={{ display: 'block', fontSize: 15 }}>{r.number} · {g ? g.name : 'No guest'}</b>
                    <span style={{ display: 'block', fontSize: 13, color: g?.overdue ? '#9B1C1C' : ds.gray }}>{g?.overdue ? (isHours(g) ? `Over time since ${clockText(g.end_at)}` : `Was due ${niceDay(g.check_out)}`) : word === 'Money left' ? `Money left ${sum}` : r.type}</span>
                  </span>
                  <span style={{ display: 'grid', justifyItems: 'end', gap: 4 }}><span style={chip(shown(r))}>{STATUS[shown(r)][0]}</span>{word === 'Owes' && <b style={{ fontSize: 13, color: colour }}>{sum}</b>}</span>
                </button>
                {on && <Detail inline room={r} onOpen={setOpenId} canClean={canClean} onCleaned={load} />}
              </div>)
          })}
        </div>) : (
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'stretch' }}>
          <section style={{ flex: '999 1 480px', minWidth: 0, display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: 12, padding: 14, alignContent: 'start' }}>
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
                    <span style={{ fontSize: 13, color: g?.overdue ? '#9B2C2C' : ds.gray, fontWeight: g?.overdue ? 700 : 400, minHeight: 18 }}>{g ? (isHours(g) ? (g.overdue ? `Over time since ${clockText(g.end_at)}` : `Short stay, ${clockText(g.start_at)} to ${clockText(g.end_at)}`) : g.overdue ? `Overdue: was due ${niceDay(g.check_out)}` : g.open_ended ? `Long stay, night ${g.night_no || 1}` : g.status === 'checked_in' ? `Night ${g.night_no} of ${g.nights}` : `${niceDay(g.check_in)} to ${niceDay(g.check_out)}`) : r.next ? `Next: ${isHours(r.next) ? clockText(r.next.start_at) + ' ' : ''}${niceDay(r.next.check_in)}` : ''}</span>
                    {g && g.balance_kobo !== null && <span style={{ fontSize: 13, display: 'flex', justifyContent: 'space-between', width: '100%' }}><span style={{ color: ds.gray }}>{balance(g.balance_kobo)[0]}</span><b style={{ color: balance(g.balance_kobo)[2] }}>{balance(g.balance_kobo)[1]}</b></span>}
                  </span>
                </button>)
            })}
          </section>
          <div style={{ flex: '1 1 300px', maxWidth: 380, minWidth: 280, borderLeft: `1px solid ${ds.border}` }}>{chosen && <Detail room={chosen} onOpen={setOpenId} canClean={canClean} onCleaned={load} />}</div>
        </div>)}
      {openId && <ReservationDetail key={openId} id={openId} canAct={canAct} canManage={canManage} onClose={() => setOpenId(null)} onChanged={load} onRebook={onRebook} />}
    </div>
  )
}

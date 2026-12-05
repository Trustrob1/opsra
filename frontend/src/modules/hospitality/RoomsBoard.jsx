/**
 * frontend/src/modules/hospitality/RoomsBoard.jsx
 * HOSP-8a - "Rooms and guests": every room as a card (status, guest, stay, balance). Tap a room to see who is in it and open the booking.
 * Also exports GuestsTable, the in-house list used by Reservations > In house. Both read GET /hospitality/properties/{id}/board.
 */
import { useCallback, useEffect, useState } from 'react'
import { pill } from './tabPill'
import { ds } from '../../utils/ds'
import { card, lab, inp, btnP, nairaShort, errBox } from '../inventory/stockUi'
import { getBoard, hospError, toNaira, niceDay } from '../../services/hospitality.service'
import ReservationDetail from './ReservationDetail'

const money = (k) => nairaShort(toNaira(k))
const STATUS = {
  occupied: ['Occupied', '#E3EDFF', '#1B4FB8'], arriving: ['Arriving', '#E4F5EA', '#1F7A44'], leaving: ['Leaving', '#FFF1DC', '#8A5300'],
  vacant: ['Vacant', '#EEF1F5', '#3D4B5E'], dirty: ['Dirty', '#FDE8E8', '#9B2C2C'], cleaning: ['Being cleaned', '#F0EAFE', '#5B3FB3'], out_of_service: ['Out of service', '#EEF1F5', '#3D4B5E'],
}
const SOURCE = { walk_in: 'Walk-in', staff: 'Staff', phone: 'Phone call', online: 'Online' }
const FILTERS = [['all', 'All rooms'], ['occupied', 'Occupied'], ['arriving', 'Arriving today'], ['leaving', 'Leaving today'], ['vacant', 'Vacant'], ['dirty', 'Dirty'], ['owing', 'Owing money']]

const chip = (s) => { const [, bg, fg] = STATUS[s] || STATUS.vacant; return { borderRadius: 999, padding: '3px 10px', fontSize: 12, fontWeight: 700, background: bg, color: fg, whiteSpace: 'nowrap' } }
const partyText = (g) => `${g.adults} adult${g.adults === 1 ? '' : 's'}${g.children ? `, ${g.children} child${g.children === 1 ? '' : 'ren'}` : ''}`
const owes = (g) => !!g && g.status === 'checked_in' && (g.balance_kobo || 0) > 0
const keep = (r, f) => f === 'all' || (f === 'owing' ? owes(r.guest) : r.status === f)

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
        <span style={{ ...chip(room.status), alignSelf: 'flex-start' }}>{STATUS[room.status][0]}</span>
      </div>
      {g ? (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
            {[['Check-in', niceDay(g.check_in)], ['Check-out', niceDay(g.check_out)], ['Nights', g.status === 'checked_in' ? `${g.nights} (night ${g.night_no})` : g.nights], ['Rate per night', money(g.rate_kobo)]].map(([a, b]) => (
              <div key={a} style={{ background: '#F6F8FB', borderRadius: 12, padding: 10 }}><div style={{ color: ds.gray, fontSize: 12 }}>{a}</div><div style={{ fontWeight: 700, color: ds.dark }}>{b}</div></div>))}
          </div>
          <div style={{ borderTop: `1px solid ${ds.border}`, paddingTop: 10, display: 'grid', gap: 6 }}>
            {row('Phone', g.phone || 'Not added')}{row('Booked via', SOURCE[g.source] || g.source)}{row('ID checked', g.id_checked ? 'Yes' : 'No')}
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
  const counts = { ...b.counts, owing: b.owing.count }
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
                    <span style={{ position: 'absolute', right: 8, top: 8, ...chip(r.status) }}>{STATUS[r.status][0]}</span>
                  </span>
                  <span style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: '10px 12px 12px', width: '100%', boxSizing: 'border-box' }}>
                    <span style={{ fontSize: 12, color: ds.gray }}>{r.type}</span>
                    <span style={{ fontWeight: 700, color: ds.dark, fontSize: 15, minHeight: 20 }}>{g ? g.name : 'No guest'}</span>
                    {g && g.status === 'checked_in' && g.nights > 0 && <span aria-hidden="true" style={{ display: 'block', height: 6, borderRadius: 3, background: '#EEF1F5', overflow: 'hidden' }}><span style={{ display: 'block', height: '100%', width: `${Math.min(100, Math.round(100 * g.night_no / g.nights))}%`, background: '#2467E3' }} /></span>}
                    <span style={{ fontSize: 13, color: ds.gray, minHeight: 18 }}>{g ? (g.status === 'checked_in' ? `Night ${g.night_no} of ${g.nights}` : `${niceDay(g.check_in)} to ${niceDay(g.check_out)}`) : r.next ? `Next: ${niceDay(r.next.check_in)}` : ''}</span>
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

/** The in-house list: one row per guest in the building (or arriving today), tap a row to see the room, the party and the bill. */
export function GuestsTable({ property, onOpen }) {
  const { b, err } = useBoard(property)
  const [f, setF] = useState('all')
  const [q, setQ] = useState('')
  const [open, setOpen] = useState('')
  if (err && !b) return <div style={errBox} role="alert">{err}</div>
  if (!b) return <div style={{ color: ds.gray }}>Loading…</div>
  const all = b.rooms.filter((r) => r.guest)
  const counts = { all: all.length, occupied: all.filter((r) => r.status === 'occupied').length, arriving: all.filter((r) => r.status === 'arriving').length, leaving: all.filter((r) => r.status === 'leaving').length, owing: all.filter((r) => owes(r.guest)).length }
  const rows = all.filter((r) => keep(r, f)).filter((r) => { const s = q.trim().toLowerCase(); return !s || `${r.guest.name} ${r.guest.phone || ''} ${r.number}`.toLowerCase().includes(s) })
  const heads = ['Room', 'Guest', 'Phone', 'Stay', 'Guests', 'Balance', 'Status']
  const cols = { display: 'grid', gridTemplateColumns: '64px 1.5fr 1.1fr 1.3fr 1fr 110px 110px', gap: 12, alignItems: 'center' }
  const stat = (l, v, n, bad) => <div style={{ ...card, padding: 14 }}><div style={lab}>{l}</div><div style={{ fontSize: 26, fontWeight: 700, color: bad ? '#9B2C2C' : ds.dark }}>{v}</div><div style={{ color: ds.gray, fontSize: 13 }}>{n}</div></div>
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12 }}>
        {stat('Guests in house', all.filter((r) => r.guest.status === 'checked_in').reduce((n, r) => n + r.guest.adults + r.guest.children, 0), `in ${all.filter((r) => r.guest.status === 'checked_in').length} rooms`)}
        {stat('Leaving today', counts.leaving, 'check-out due')}{stat('Arriving today', counts.arriving, 'not checked in yet')}
        {b.owing.total_kobo !== null && b.owing.total_kobo !== undefined && stat('Owed by guests', money(b.owing.total_kobo), `on ${b.owing.count} bill${b.owing.count === 1 ? '' : 's'}`, b.owing.count > 0)}
      </div>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', flex: 1 }}>
          {[['all', 'Everyone'], ['owing', 'Owing money'], ['leaving', 'Leaving today'], ['arriving', 'Arriving today']].map(([k, l]) => <button key={k} type="button" aria-pressed={f === k} style={pill(f === k)} onClick={() => setF(k)}>{l} · {counts[k]}</button>)}
        </div>
        <input aria-label="Search guest, phone or room" placeholder="Search guest, phone or room" style={{ ...inp, maxWidth: 260 }} value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {rows.length === 0 ? <div style={{ ...card, color: ds.gray }}>No guests match.</div> : (
        <div style={{ ...card, padding: 0, overflowX: 'auto' }}>
          <div style={{ minWidth: 860 }}>
            <div style={{ ...cols, padding: '10px 18px', borderBottom: `1px solid ${ds.border}`, color: ds.gray, fontSize: 12, fontWeight: 700, letterSpacing: '.06em' }}>{heads.map((h) => <span key={h}>{h.toUpperCase()}</span>)}</div>
            {rows.map((r) => {
              const g = r.guest, isOpen = open === r.unit_id
              return (
                <div key={r.unit_id} style={{ borderBottom: `1px solid ${ds.border}` }}>
                  <button type="button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? '' : r.unit_id)} style={{ ...cols, width: '100%', textAlign: 'left', padding: '12px 18px', background: isOpen ? '#F3F7FE' : '#fff', border: 0, cursor: 'pointer', fontFamily: ds.fontDm, fontSize: 14, color: ds.dark }}>
                    <b style={{ fontSize: 16 }}>{r.number}</b>
                    <span><b>{g.name}</b><br /><span style={{ color: ds.gray, fontSize: 12 }}>{r.type}</span></span>
                    <span>{g.phone || '—'}</span>
                    <span>{niceDay(g.check_in)} to {niceDay(g.check_out)}<br /><span style={{ color: ds.gray, fontSize: 12 }}>{g.status === 'checked_in' ? `Night ${g.night_no} of ${g.nights}` : 'Arrives today'}</span></span>
                    <span>{partyText(g)}</span>
                    <b style={{ color: (g.balance_kobo || 0) > 0 ? '#9B2C2C' : '#1F7A44' }}>{g.balance_kobo === null ? '—' : money(g.balance_kobo)}</b>
                    <span><span style={chip(r.status)}>{STATUS[r.status][0]}</span></span>
                  </button>
                  {isOpen && (
                    <div style={{ background: '#F6F8FB', padding: '14px 18px 18px 82px', display: 'flex', flexWrap: 'wrap', gap: 24, alignItems: 'flex-start' }}>
                      <div style={{ flex: '1 1 200px', fontSize: 14, lineHeight: 1.6, color: ds.dark }}><div style={lab}>Who is in the room</div>{g.name} (booker), {partyText(g)}.<br />ID checked: {g.id_checked ? 'yes' : 'no'}</div>
                      <div style={{ flex: '1 1 200px', fontSize: 14, lineHeight: 1.6, color: ds.dark }}><div style={lab}>The bill</div>{g.charges_kobo === null ? 'Not available.' : <>Charges {money(g.charges_kobo)}<br />Paid {money(g.paid_kobo)}</>}</div>
                      <div style={{ flex: '1 1 220px', fontSize: 14, lineHeight: 1.6, color: ds.dark }}><div style={lab}>Notes</div>{g.notes || 'No notes.'}</div>
                      <button type="button" style={btnP} onClick={() => onOpen(g.reservation_id)}>Open booking and bill</button>
                    </div>)}
                </div>)
            })}
          </div>
        </div>)}
    </div>
  )
}

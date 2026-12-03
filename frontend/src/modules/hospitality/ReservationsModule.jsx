/**
 * frontend/src/modules/hospitality/ReservationsModule.jsx
 * HOSP-2a — Reservations: Today (arrivals, departures), Calendar, New booking, All bookings, Room blocks.
 */
import { useCallback, useEffect, useState } from 'react'
import { pill } from './tabPill'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import useAuthStore from '../../store/authStore'
import { card, lab, inp, btnP, btnG, disabled, errBox } from '../inventory/stockUi'
import {
  getOverview, getProperties, getToday, getReservations, getBlocks, createBlock, deleteBlock, getUnits, hospError,
  isoToday, addDays, niceDay,
} from '../../services/hospitality.service'
import ReservationCalendar from './ReservationCalendar'
import ReservationDetail from './ReservationDetail'
import BookingForm from './BookingForm'
import { GuestsTable } from './RoomsBoard'   // HOSP-8a

const TABS = [['today', 'Today'], ['inhouse', 'In house'], ['calendar', 'Calendar'], ['new', 'New booking'], ['all', 'All bookings'], ['blocks', 'Room blocks']]
const STATUS = { confirmed: 'Booked', held: 'Held', checked_in: 'In house', checked_out: 'Checked out', cancelled: 'Cancelled', no_show: 'No-show' }

function Row({ r, onOpen }) {
  return (
    <button type="button" onClick={() => onOpen(r.id)} style={{ display: 'flex', width: '100%', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', textAlign: 'left', background: '#fff', border: `1px solid ${ds.border}`, borderRadius: 10, padding: '10px 14px', minHeight: 48, cursor: 'pointer', marginBottom: 8, fontFamily: ds.fontDm }}>
      <span style={{ color: ds.dark, fontWeight: 600 }}>{r.guest_name} <span style={{ color: ds.gray, fontWeight: 400 }}>· Room {r.unit_number} ({r.type_name})</span></span>
      <span style={{ color: ds.gray, fontSize: 14 }}>{niceDay(r.check_in)} to {niceDay(r.check_out)} · {STATUS[r.status] || r.status}</span>
    </button>
  )
}

function TodayTab({ property, refreshKey, onOpen }) {
  const [b, setB] = useState(null)
  const [err, setErr] = useState('')
  useEffect(() => { getToday(property.id).then((x) => { setB(x); setErr('') }).catch((e) => setErr(hospError(e))) }, [property.id, refreshKey])
  if (err) return <div style={errBox} role="alert">{err}</div>
  if (!b) return <div style={{ color: ds.gray }}>Loading…</div>
  const stat = (label, value) => <div style={card}><div style={lab}>{label}</div><div style={{ fontSize: 22, fontWeight: 700, color: ds.dark }}>{value}</div></div>
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12 }}>
        {stat('Arriving', b.arrivals.length)}{stat('Leaving', b.departures.length)}{stat('In house', b.in_house)}{stat('Occupancy', `${b.occupancy_percent}%`)}
      </div>
      <section><h3 style={{ margin: '0 0 8px', fontSize: 16, color: ds.dark }}>Arrivals</h3>
        {b.arrivals.length === 0 ? <p style={{ color: ds.gray, margin: 0 }}>Nobody is due to arrive.</p> : b.arrivals.map((r) => <Row key={r.id} r={r} onOpen={onOpen} />)}</section>
      <section><h3 style={{ margin: '0 0 8px', fontSize: 16, color: ds.dark }}>Departures</h3>
        {b.departures.length === 0 ? <p style={{ color: ds.gray, margin: 0 }}>Nobody is due to leave.</p> : b.departures.map((r) => <Row key={r.id} r={r} onOpen={onOpen} />)}</section>
    </div>
  )
}

function AllTab({ property, refreshKey, onOpen }) {
  const [rows, setRows] = useState(null)
  const [q, setQ] = useState('')
  const [status, setStatus] = useState('')
  const [err, setErr] = useState('')
  useEffect(() => {
    getReservations(property.id, { start: addDays(isoToday(), -30), end: addDays(isoToday(), 180), ...(status ? { status } : {}), ...(q.trim() ? { q: q.trim() } : {}) })
      .then((x) => { setRows(x); setErr('') }).catch((e) => setErr(hospError(e)))
  }, [property.id, q, status, refreshKey])
  return (
    <div>
      {err && <div style={errBox} role="alert">{err}</div>}
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
        <input aria-label="Search by guest name or phone" placeholder="Search guest name or phone" style={{ ...inp, maxWidth: 300 }} value={q} onChange={(e) => setQ(e.target.value)} />
        <select aria-label="Status" style={{ ...inp, maxWidth: 200 }} value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All statuses</option>{Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
      </div>
      {!rows ? <div style={{ color: ds.gray }}>Loading…</div> : rows.length === 0 ? <p style={{ color: ds.gray }}>No bookings found (showing the last 30 days and the next 6 months).</p> : rows.map((r) => <Row key={r.id} r={r} onOpen={onOpen} />)}
    </div>
  )
}

function BlocksTab({ property, canManage }) {
  const [units, setUnits] = useState([])
  const [blocks, setBlocks] = useState([])
  const [f, setF] = useState({ unit_id: '', start_date: isoToday(), end_date: addDays(isoToday(), 1), reason: 'maintenance', note: '' })
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => {
    Promise.all([getUnits(property.id), getBlocks(property.id)]).then(([u, b]) => { setUnits(u); setBlocks(b); setF((x) => ({ ...x, unit_id: x.unit_id || u[0]?.id || '' })) }).catch((e) => setErr(hospError(e)))
  }, [property.id])
  useEffect(() => { load() }, [load])
  const run = async (fn) => { setBusy(true); setErr(''); try { await fn(); load() } catch (e) { setErr(hospError(e)) } finally { setBusy(false) } }
  const num = (id) => units.find((u) => u.id === id)?.number || '?'
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      {err && <div style={errBox} role="alert">{err}</div>}
      <section style={card}>
        <h3 style={{ margin: '0 0 10px', fontSize: 16, color: ds.dark }}>Rooms taken out of sale</h3>
        {blocks.length === 0 && <p style={{ margin: 0, color: ds.gray }}>None. Use this for repairs or when the owner stays.</p>}
        {blocks.map((b) => (
          <div key={b.id} style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', minHeight: 40 }}>
            <span style={{ color: ds.dark }}>Room {num(b.unit_id)} · {niceDay(b.start_date)} to {niceDay(b.end_date)} · {String(b.reason).replace('_', ' ')}{b.note ? ` · ${b.note}` : ''}</span>
            {canManage && <button type="button" style={btnG} disabled={busy} onClick={() => run(() => deleteBlock(b.id))}>Remove</button>}
          </div>))}
      </section>
      {canManage && (
        <section style={card}>
          <h3 style={{ margin: '0 0 10px', fontSize: 16, color: ds.dark }}>Block a room</h3>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10, alignItems: 'end' }}>
            <div><label style={lab} htmlFor="bl-u">Room</label>
              <select id="bl-u" style={inp} value={f.unit_id} onChange={(e) => setF({ ...f, unit_id: e.target.value })}>{units.map((u) => <option key={u.id} value={u.id}>{u.number}</option>)}</select></div>
            <div><label style={lab} htmlFor="bl-s">From</label><input id="bl-s" style={inp} type="date" value={f.start_date} onChange={(e) => setF({ ...f, start_date: e.target.value })} /></div>
            <div><label style={lab} htmlFor="bl-e">Back in sale on</label><input id="bl-e" style={inp} type="date" value={f.end_date} onChange={(e) => setF({ ...f, end_date: e.target.value })} /></div>
            <div><label style={lab} htmlFor="bl-r">Reason</label>
              <select id="bl-r" style={inp} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })}><option value="maintenance">Maintenance</option><option value="owner_use">Owner use</option><option value="other">Other</option></select></div>
            <div><label style={lab} htmlFor="bl-n">Note (optional)</label><input id="bl-n" style={inp} maxLength={500} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></div>
            <div><button type="button" style={disabled(btnP, busy || !f.unit_id)} disabled={busy || !f.unit_id}
              onClick={() => run(() => createBlock({ unit_id: f.unit_id, start_date: f.start_date, end_date: f.end_date, reason: f.reason, note: f.note.trim() || null }))}>Block room</button></div>
          </div>
        </section>)}
    </div>
  )
}

export default function ReservationsModule() {
  const isMobile = useIsMobile()
  const pad = { padding: isMobile ? 16 : 28, fontFamily: ds.fontDm }
  const [overview, setOverview] = useState(null)
  const [properties, setProperties] = useState([])
  const [propertyId, setPropertyId] = useState('')
  const [tab, setTab] = useState('today')
  const [openId, setOpenId] = useState(null)
  const [prefill, setPrefill] = useState(null)
  const [bump, setBump] = useState(0)
  const [err, setErr] = useState('')

  useEffect(() => {
    Promise.all([getOverview(), getProperties()]).then(([o, p]) => { setOverview(o); setProperties(p); setPropertyId(p[0]?.id || '') }).catch((e) => setErr(hospError(e)))
  }, [])

  if (err) return <div style={pad}><div style={errBox} role="alert">{err}</div></div>
  if (!overview) return <div style={{ ...pad, color: ds.gray }}>Loading…</div>
  const property = properties.find((p) => p.id === propertyId)
  if (!property) return <div style={pad}><div style={card}>Set up your property first under Hotel &amp; Shortlets.</div></div>

  const canManage = !!overview.can_manage
  const canAct = canManage || useAuthStore.getState().hasPermission('front_desk')
  const changed = () => setBump((n) => n + 1)

  return (
    <div style={pad}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 16 }}>
        <h1 style={{ margin: 0, fontSize: 22, color: ds.dark }}>Reservations</h1>
        {properties.length > 1 && (
          <select aria-label="Property" value={propertyId} onChange={(e) => setPropertyId(e.target.value)} style={{ minHeight: 42, borderRadius: 10, border: `1.5px solid ${ds.border}`, padding: '0 12px', fontSize: 14 }}>
            {properties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>)}
      </div>
      <div role="tablist" style={{ display: 'flex', gap: 6, marginBottom: 16, flexWrap: 'wrap' }}>
        {TABS.filter(([id]) => id !== 'new' || canAct).map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => { setTab(id); if (id !== 'new') setPrefill(null) }} style={{ ...pill(tab === id) }}>{label}</button>))}
      </div>

      {tab === 'today' && <TodayTab key={property.id} property={property} refreshKey={bump} onOpen={setOpenId} />}
      {tab === 'inhouse' && <GuestsTable key={property.id} property={property} onOpen={setOpenId} />}
      {tab === 'calendar' && <ReservationCalendar key={property.id} property={property} refreshKey={bump} onOpen={setOpenId}
        onBookFrom={(day, unit) => { if (!canAct || day < isoToday()) return; setPrefill({ check_in: day, check_out: addDays(day, 1), unit }); setTab('new') }} />}
      {tab === 'new' && canAct && <BookingForm key={`${property.id}-${prefill?.check_in || ''}`} property={property} prefill={prefill}
        onBooked={(r) => { changed(); setPrefill(null); setTab('today'); setOpenId(r.id) }} />}
      {tab === 'all' && <AllTab key={property.id} property={property} refreshKey={bump} onOpen={setOpenId} />}
      {tab === 'blocks' && <BlocksTab key={property.id} property={property} canManage={canManage} />}

      {openId && <ReservationDetail key={openId} id={openId} canAct={canAct} canManage={canManage} onClose={() => setOpenId(null)} onChanged={changed} />}
    </div>
  )
}

/**
 * frontend/src/modules/hospitality/ReservationsModule.jsx
 * HOSP-2a — Reservations: Today (arrivals, departures), Rooms, Calendar, New booking, All bookings, Room blocks.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import GuestRequests from './GuestRequests'
import GuestCalls from './GuestCalls'
import usePending from './usePending'
import { Badge, SoundToggle } from './PendingBadge'
import { pill } from './tabPill'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import useAuthStore from '../../store/authStore'
import { card, lab, inp, btnP, btnG, disabled, errBox } from '../inventory/stockUi'
import {
  getOverview, getProperties, getToday, getBlocks, createBlock, deleteBlock, getUnits, hospError,
  isoToday, addDays, niceDay,
} from '../../services/hospitality.service'
import ReservationCalendar from './ReservationCalendar'
import ReservationDetail from './ReservationDetail'
import BookingForm from './BookingForm'
import BookingSaved from './BookingSaved'     // BOOKING-FLOW-1
import BookingGroupPanel from './BookingGroupPanel'
import DiscountApprovals from './DiscountApprovals'
import GroupsList from './GroupsList'
import ReservedRooms from './ReservedRooms'     // BOOKING-FLOW-2e
import LateArrivals from './LateArrivals'     // BOOKING-FLOW-2c
import TodayRow, { Chip, GroupChip, StayingRow } from './TodayRow'     // TODAY-DESK-1
import ReservationSearch from './ReservationSearch'     // TODAY-DESK-1d
import { ArrowLeft, Plus } from 'lucide-react'
import { SectionHead, NoneLine } from './SectionHead'
import RoomsBoard, { GuestsTable } from './RoomsBoard'   // HOSP-8a
import AllTab from './AllBookings'   // REPORT-2
import { peekNav, clearNav } from './hospNav'

const TABS = [['today', 'Today'], ['rooms', 'Rooms'], ['inhouse', 'In house'], ['calendar', 'Calendar'], ['reserved', 'Reserved rooms'], ['new', 'New booking'], ['all', 'All bookings'], ['groups', 'Groups'], ['blocks', 'Block room']]
const STATUS = { confirmed: 'Booked', held: 'Held', checked_in: 'In house', checked_out: 'Checked out', cancelled: 'Cancelled', no_show: 'No-show' }

function Row({ r, onOpen, onOpenGroup }) {
  return (
    <button type="button" onClick={() => onOpen(r.id)} style={{ display: 'flex', width: '100%', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', textAlign: 'left', background: '#fff', border: `1px solid ${ds.border}`, borderRadius: 10, padding: '10px 14px', minHeight: 48, cursor: 'pointer', marginBottom: 8, fontFamily: ds.fontDm }}>
      <span style={{ color: ds.dark, fontWeight: 600 }}>{r.guest_name} <span style={{ color: ds.gray, fontWeight: 400 }}>· Room {r.unit_number} ({r.type_name})</span>{r.group_id && onOpenGroup && <GroupChip id={r.group_id} onOpenGroup={onOpenGroup} />}</span>
      <span style={{ color: ds.gray, fontSize: 14 }}>{niceDay(r.check_in)} to {niceDay(r.check_out)} · {STATUS[r.status] || r.status}</span>
    </button>
  )
}

// TODAY-DESK-1f: the rarely used tabs live behind one "More" button
function MoreMenu({ active, items, onPick }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  useEffect(() => {
    const away = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', away)
    return () => document.removeEventListener('mousedown', away)
  }, [])
  return (
    <span ref={ref} style={{ position: 'relative', display: 'inline-block' }} onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false) }}>
      <button type="button" aria-haspopup="true" aria-expanded={open} onClick={() => setOpen((o) => !o)} style={{ ...pill(active), display: 'inline-flex', alignItems: 'center' }}>More ▾</button>
      {open && (
        <div style={{ position: 'absolute', top: 'calc(100% + 6px)', left: 0, minWidth: 180, background: '#fff', border: `1px solid ${ds.border}`, borderRadius: 12, boxShadow: '0 16px 40px rgba(15,27,45,.16)', padding: 6, zIndex: 30 }}>
          {items.map(([id, label]) => <button key={id} type="button" onClick={() => { setOpen(false); onPick(id) }} style={{ ...btnG, width: '100%', justifyContent: 'flex-start', border: 0, minHeight: 44 }}>{label}</button>)}
        </div>)}
    </span>
  )
}

function TodayTab({ property, refreshKey, onOpen, onOpenGroup, onReviewHolds, counts, canAct, canManage, onChanged, goTab }) {
  const [b, setB] = useState(null)
  const [err, setErr] = useState('')
  const [lateIds, setLateIds] = useState([])
  useEffect(() => { getToday(property.id).then((x) => { setB(x); setErr('') }).catch((e) => setErr(hospError(e))) }, [property.id, refreshKey])
  if (err) return <div style={errBox} role="alert">{err}</div>
  if (!b) return <div style={{ color: ds.gray }}>Loading…</div>
  // TODAY-DESK-1e: each card is a shortcut to the thing it counts
  const stillPaying = b.arrivals.filter((r) => r.status === 'held').length
  const owing = b.departures.filter((r) => r.balance_kobo > 0).length
  const jump = (id) => { const el = document.getElementById(id); if (el) el.scrollIntoView({ block: 'start' }) }
  const stat = (label, value, hint, what, go) => (
    <button type="button" onClick={go} aria-label={`${label} ${value}. ${what}`} style={{ ...card, textAlign: 'left', cursor: 'pointer', font: 'inherit', width: '100%' }}>
      <span style={lab}>{label}</span>
      <span style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 22, fontWeight: 700, color: ds.dark }}>{value}</span><span style={{ fontSize: 13.5, color: ds.gray }}>{hint}</span>
      </span>
    </button>)
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      {counts?.group_holds_ended > 0 && (
        <div role="status" style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', background: '#FFF1D6', border: '1px solid #F0D9A0', borderRadius: 12, padding: '12px 16px', fontFamily: ds.fontDm }}>
          <Chip tone="warn">Needs action</Chip>
          <span style={{ fontWeight: 600, fontSize: 15, color: '#5E3C00' }}>{counts.group_holds_ended === 1 ? '1 group hold has ended' : `${counts.group_holds_ended} group holds have ended`} with rooms still unpaid. Rooms stay blocked until you release them.</span>
          <button type="button" style={{ ...btnP, minHeight: 40, marginLeft: 'auto' }} onClick={onReviewHolds}>Review them</button>
        </div>)}
      {counts?.late_arrivals > 0 && (
        <div role="status" style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', background: '#FFF1D6', border: '1px solid #F0D9A0', borderRadius: 12, padding: '12px 16px', fontFamily: ds.fontDm }}>
          <Chip tone="warn">Needs action</Chip>
          <span style={{ fontWeight: 600, fontSize: 15, color: '#5E3C00' }}>{counts.late_arrivals === 1 ? '1 booking is overdue' : `${counts.late_arrivals} bookings are overdue`} and still holding {counts.late_arrivals === 1 ? 'a room' : 'rooms'}. The guests have not come. Rooms stay blocked until you release them.</span>
          <button type="button" style={{ ...btnP, minHeight: 40, marginLeft: 'auto' }} onClick={() => jump('today-late')}>Review them</button>
        </div>)}
      {canManage && <DiscountApprovals property={property} signal={counts?.discount_approvals} onChanged={onChanged} />}
      <GuestCalls property={property} scope="reception" setErr={setErr} signal={counts?.reception_calls} />
      <GuestRequests property={property} scope="desk" setErr={setErr} signal={counts?.desk_requests} />
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12 }}>
        {stat('Arriving', b.arrivals.length, stillPaying ? `${stillPaying} still paying` : 'to check in', 'Go to arrivals', () => jump('today-arrivals'))}
        {stat('Leaving', b.departures.length, owing ? `${owing} ${owing === 1 ? 'owes' : 'owe'} money` : 'to check out', 'Go to departures', () => jump('today-departures'))}
        {stat('In house', b.in_house, 'guests staying', 'Go to the staying tonight list', () => jump('today-staying'))}
        {stat('Occupancy', `${b.occupancy_percent}%`, `${b.in_house} of ${b.units} rooms`, 'Open the calendar', () => goTab('calendar'))}
      </div>
      <LateArrivals property={property} canAct={canAct} refreshKey={refreshKey} onOpen={onOpen} onChanged={onChanged} onLoaded={setLateIds} />
      <section id="today-arrivals"><SectionHead kind="arrival" label="Arrivals" count={b.arrivals.length} hint="to check in" />
        {b.arrivals.filter((r) => !lateIds.includes(r.id)).length === 0 ? <NoneLine>Nobody is due to arrive today.</NoneLine> : b.arrivals.filter((r) => !lateIds.includes(r.id)).map((r) => <TodayRow key={r.id} r={r} kind="arrival" today={b.date} canAct={canAct} canManage={canManage} onOpen={onOpen} onOpenGroup={onOpenGroup} onChanged={onChanged} />)}</section>
      <section id="today-departures"><SectionHead kind="departure" label="Departures" count={b.departures.length} hint="to check out" />
        {b.departures.length === 0 ? <NoneLine>Nobody is due to leave today.</NoneLine> : b.departures.map((r) => <TodayRow key={r.id} r={r} kind="departure" today={b.date} canAct={canAct} onOpen={onOpen} onOpenGroup={onOpenGroup} onChanged={onChanged} />)}</section>
      <section id="today-staying"><SectionHead kind="staying" label="Staying tonight" count={b.staying ? b.staying.length : 0} hint="in house, not leaving today" />
        {!b.staying || b.staying.length === 0 ? <NoneLine>Nobody else is staying tonight.</NoneLine> : (
          <div style={{ background: '#fff', border: `1px solid ${ds.border}`, borderRadius: 12, overflow: 'hidden' }}>
            {b.staying.slice(0, 6).map((r) => <StayingRow key={r.id} r={r} canAct={canAct} onOpen={onOpen} />)}
            <button type="button" onClick={() => goTab('inhouse')} style={{ ...btnG, width: '100%', border: 0, borderRadius: 0, minHeight: 44 }}>{b.staying.length > 6 ? `View all ${b.in_house} guests in house` : 'Open the full in house list'}</button>
          </div>)}</section>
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
  const [nav, setNav] = useState(() => peekNav('hosp-res'))     // REPORT-2: opened from Home or Reports with a filter
  const [tab, setTab] = useState(() => nav?.tab || 'today')
  useEffect(() => { clearNav() }, [])
  const counts = usePending(propertyId, overview?.can_manage ? ['desk_requests', 'reception_calls', 'discount_approvals', 'group_holds_ended'] : ['desk_requests', 'reception_calls', 'group_holds_ended', 'late_arrivals'])
  const [openId, setOpenId] = useState(null)
  const [openMode, setOpenMode] = useState('')     // TODAY-DESK-1: 'checkin' opens the booking straight into the check-in form
  const [prefill, setPrefill] = useState(null)
  const [saved, setSaved] = useState(null)         // BOOKING-FLOW-1: the result of the booking just made
  const [groupId, setGroupIdState] = useState(null)
  const [groupIntent, setGroupIntent] = useState('')
  const setGroupId = (id, intent = '') => { setGroupIntent(['remind', 'release', 'pay'].includes(intent) ? intent : ''); setGroupIdState(id) }
  const [groupsView, setGroupsView] = useState('open')
  const [bump, setBump] = useState(0)
  const [err, setErr] = useState('')

  useEffect(() => {
    Promise.all([getOverview(), getProperties()]).then(([o, p]) => { setOverview(o); setProperties(p); setPropertyId(p[0]?.id || '') }).catch((e) => setErr(hospError(e)))
  }, [])

  if (err) return <div style={pad}><div style={errBox} role="alert">{err}</div></div>
  if (!overview) return <div style={{ ...pad, color: ds.gray }}>Loading…</div>
  const property = properties.find((p) => p.id === propertyId)
  if (!property) return <div style={pad}><div style={card}>Set up your property first under Home.</div></div>

  const canManage = !!overview.can_manage
  const canAct = canManage || useAuthStore.getState().hasPermission('front_desk')
  const changed = () => setBump((n) => n + 1)
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`
  const waiting = [counts.desk_requests > 0 && plural(counts.desk_requests, 'guest request waiting', 'guest requests waiting'),
    counts.reception_calls > 0 && plural(counts.reception_calls, 'guest asking for reception', 'guests asking for reception'),
    canAct && counts.late_arrivals > 0 && plural(counts.late_arrivals, 'booking overdue', 'bookings overdue'),
    canAct && counts.group_holds_ended > 0 && plural(counts.group_holds_ended, 'group hold ended', 'group holds ended'),
    canManage && counts.discount_approvals > 0 && plural(counts.discount_approvals, 'discount to approve', 'discounts to approve')].filter(Boolean)
  const openBooking = (id, mode = '') => { setOpenMode(typeof mode === 'string' ? mode : ''); setOpenId(id) }

  return (
    <div style={pad}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 16 }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 22, color: ds.dark }}>Reservations</h1>
          <div style={{ color: ds.gray, fontSize: 14, marginTop: 2 }}>{niceDay(isoToday())} · {property.name}</div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', flex: '1 1 320px', justifyContent: 'flex-end' }}>
          {properties.length > 1 && (
            <select aria-label="Property" value={propertyId} onChange={(e) => setPropertyId(e.target.value)} style={{ minHeight: 44, borderRadius: 10, border: `1.5px solid ${ds.border}`, padding: '0 12px', fontSize: 14 }}>
              {properties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>)}
          <ReservationSearch key={property.id} property={property} canAct={canAct} refreshKey={bump} onOpen={openBooking} />
          {canAct && tab !== 'new' && <button type="button" style={{ ...btnP, minHeight: 44 }} onClick={() => { setPrefill(null); setSaved(null); setTab('new') }}><Plus size={18} aria-hidden="true" />New booking</button>}
        </div>
      </div>
      {tab === 'new' && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 16, flexWrap: 'wrap' }}>
          <button type="button" style={{ ...btnG, minHeight: 40 }} onClick={() => { setTab('today'); setPrefill(null); setSaved(null) }}><ArrowLeft size={16} aria-hidden="true" />Today</button>
          <h2 style={{ margin: 0, fontSize: 20, color: ds.dark }}>New booking</h2>
        </div>)}
      {tab !== 'new' && <div role="tablist" style={{ display: 'flex', gap: 6, marginBottom: 16, flexWrap: 'wrap' }}>
        {TABS.filter(([id]) => !['new', 'inhouse', 'blocks'].includes(id)).map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => { setNav(null); setTab(id); if (id === 'groups') setGroupsView('open'); if (id !== 'new') setPrefill(null) }} style={{ ...pill(tab === id), display: 'inline-flex', alignItems: 'center' }}>{label}{id === 'today' && <Badge n={(counts.desk_requests || 0) + (counts.reception_calls || 0) + (counts.late_arrivals || 0)} />}{id === 'groups' && <Badge n={counts.group_holds_ended || 0} />}</button>))}
        <MoreMenu active={tab === 'blocks'} items={[['blocks', 'Block room']]} onPick={(id) => { setTab(id); setPrefill(null) }} />
        <span style={{ marginLeft: 'auto' }}><SoundToggle /></span>
      </div>}
      {tab !== 'today' && tab !== 'groups' && waiting.length > 0 && (
        <div role="status" style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', background: '#FFF1D6', border: '1px solid #F0D9A0', borderRadius: 12, padding: '10px 16px', marginBottom: 16, fontFamily: ds.fontDm }}>
          <Chip tone="warn">Needs you now</Chip>
          <span style={{ fontWeight: 600, fontSize: 15, color: '#5E3C00' }}>{waiting.join(' · ')}</span>
          <button type="button" style={{ ...btnG, minHeight: 40, marginLeft: 'auto' }} onClick={() => { setTab('today'); setPrefill(null) }}>Go to Today</button>
        </div>)}

      {tab === 'today' && <TodayTab key={property.id} property={property} refreshKey={bump} onOpen={openBooking} counts={counts} canAct={canAct} canManage={canManage} onChanged={changed} goTab={setTab} onOpenGroup={setGroupId} onReviewHolds={() => { setGroupsView('ended'); setTab('groups') }} />}
      {tab === 'reserved' && <ReservedRooms key={property.id} property={property} canAct={canAct} refreshKey={bump} onOpen={openBooking} onOpenGroup={setGroupId} onChanged={changed} />}
      {tab === 'rooms' && <RoomsBoard key={`${property.id}-${nav?.filter || ''}-${nav?.unit || ''}`} property={property} initialFilter={nav?.filter || 'all'} initialUnit={nav?.unit || ''} canManage={canManage} canAct={canAct} />}
      {tab === 'inhouse' && <GuestsTable key={property.id} property={property} onOpen={openBooking} />}
      {tab === 'calendar' && <ReservationCalendar key={property.id} property={property} refreshKey={bump} onOpen={openBooking}
        onBookFrom={(day, unit) => { if (!canAct || day < isoToday()) return; setPrefill({ check_in: day, check_out: addDays(day, 1), unit }); setTab('new') }} />}
      {tab === 'new' && canAct && !saved && <BookingForm key={`${property.id}-${prefill?.check_in || ''}-${prefill?.unit?.id || ''}`} property={property} prefill={prefill}
        onBooked={(r) => { changed(); setPrefill(null); setSaved(r); window.scrollTo({ top: 0 }) }} />}
      {tab === 'new' && canAct && saved && <BookingSaved result={saved}
        onOpen={(id) => { setSaved(null); setTab('today'); openBooking(id) }}
        onOpenGroup={() => { const g = saved.group; setSaved(null); setTab('today'); setGroupId(g?.id || null) }}
        onPay={() => { const r = saved; setSaved(null); setTab('today'); if (r.group) setGroupId(r.group.id); else openBooking(r.reservations[0].id) }}
        onAnother={() => setSaved(null)} onToday={() => { setSaved(null); setTab('today') }} />}
      {tab === 'all' && <AllTab key={property.id} property={property} initial={nav} refreshKey={bump} onOpen={openBooking} onOpenGroup={setGroupId} />}
      {tab === 'groups' && <GroupsList key={`${property.id}-${groupsView}`} property={property} refreshKey={bump} initialView={groupsView} canAct={canAct} onOpenGroup={setGroupId} />}
      {tab === 'blocks' && <BlocksTab key={property.id} property={property} canManage={canManage} />}

      {openId && <ReservationDetail key={`${openId}-${openMode}`} id={openId} initialMode={openMode} canAct={canAct} canManage={canManage} onClose={() => setOpenId(null)} onChanged={changed}
        onOpenGroup={(gid) => { setOpenId(null); setGroupId(gid) }} />}
      {groupId && <BookingGroupPanel key={`${groupId}-${groupIntent}`} intent={groupIntent} groupId={groupId} propertyId={property.id} canAct={canAct} onClose={() => setGroupId(null)} onChanged={changed}
        onOpenBooking={(id) => { setGroupId(null); openBooking(id) }} />}
    </div>
  )
}

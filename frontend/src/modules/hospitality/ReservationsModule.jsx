/**
 * frontend/src/modules/hospitality/ReservationsModule.jsx
 * HOSP-2a / DASH-2 — Reservations has three tabs: Today (the desk's work), Rooms (now or calendar, with room blocks) and
 * Bookings (every list of bookings). New booking is the button at the top.
 */
import { statusText } from './overdue'   // OVERDUE-1
import { useBranch, useBranchStore } from './branchStore'
import Loading from '../../components/Loading'
import { useCallback, useEffect, useState } from 'react'
import GuestCalls from './GuestCalls'
import usePending from './usePending'
import { Badge } from './PendingBadge'
import { Segmented } from './toolbarUi'     // TOOLBAR-1
import { bar } from './toolbarStyles'
import { ds } from '../../utils/ds'
import { NavSections } from '../../components/navSections'   // NAV-3
import { useIsMobile } from '../../hooks/useIsMobile'
import useAuthStore from '../../store/authStore'
import { card, lab, inp, btnP, btnG, disabled, errBox } from '../inventory/stockUi'
import {
  getOverview, getProperties, getToday, getLateArrivals, getBlocks, createBlock, deleteBlock, getUnits, hospError,
  isoToday, addDays, niceDay, getShortStay,
} from '../../services/hospitality.service'
import ReservationCalendar from './ReservationCalendar'
import ReservationDetail from './ReservationDetail'
import BookingForm from './BookingForm'
import LongStayForm from './LongStayForm'       // LONG-STAY-1
import ShortStayForm from './ShortStayForm'     // SHORT-STAY-2
import { isHours, stayRange } from './shortStayLogic'
import BookingSaved from './BookingSaved'     // BOOKING-FLOW-1
import BookingGroupPanel from './BookingGroupPanel'
import DiscountApprovals from './DiscountApprovals'
import { CompApprovals } from './Complimentary'
import LateArrivals from './LateArrivals'     // BOOKING-FLOW-2c
import { Chip, GroupChip } from './TodayRow'
import TodayBoard from './TodayBoard'     // TODAY-3
import { Dialog } from './BookingScreenParts'
import ReservationSearch from './ReservationSearch'     // TODAY-DESK-1d
import { ArrowLeft, Plus, Sun, BedDouble, CalendarCheck, Wallet, ConciergeBell, Users } from 'lucide-react'
import RoomsBoard from './RoomsBoard'   // HOSP-8a
import BookingsTab from './BookingsTab'   // DASH-2
import TopupsTab from './TopupsTab'   // TOPUP-PANEL-1
import { guestFrom } from './bookingsLogic'
import GuestsTab from './GuestsTab'   // BRANCHES-3c
import RequestsScreen from './RequestsScreen'   // REQ-ONE-1
import { requestTabsOnly } from './requestsLogic'
import { peekNav, clearNav } from './hospNav'
import { readScreen, writeScreen } from '../../utils/screenCache'   // RES-SPEED-1

const STATUS = { confirmed: 'Booked', held: 'Held', checked_in: 'In house', checked_out: 'Checked out', cancelled: 'Cancelled', no_show: 'No-show' }

function Row({ r, onOpen, onOpenGroup }) {
  return (
    <button type="button" onClick={() => onOpen(r.id)} style={{ display: 'flex', width: '100%', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', textAlign: 'left', background: '#fff', border: `1px solid ${ds.border}`, borderRadius: 10, padding: '10px 14px', minHeight: 48, cursor: 'pointer', marginBottom: 8, fontFamily: ds.fontDm }}>
      <span style={{ color: ds.dark, fontWeight: 600 }}>{r.guest_name} <span style={{ color: ds.gray, fontWeight: 400 }}>· Room {r.unit_number} ({r.type_name})</span>{r.group_id && onOpenGroup && <GroupChip id={r.group_id} onOpenGroup={onOpenGroup} />}</span>
      <span style={{ color: ds.gray, fontSize: 14 }}>{isHours(r) ? stayRange(r) : `${niceDay(r.check_in)} to ${niceDay(r.check_out)}`} · {statusText(r, STATUS[r.status] || r.status)}</span>
    </button>
  )
}

function TodayTab({ property, refreshKey, onOpen, onOpenGroup, onReviewHolds, counts, canAct, canManage, onChanged, toolSlot, onUsage }) {
  const name = `res-today:${property.id}:${isoToday()}`     // RES-SPEED-1: last rows first, fresh ones replace them
  const lateName = `res-late:${property.id}:${isoToday()}`
  const [b, setB] = useState(() => readScreen(name))
  const [err, setErr] = useState('')
  const [lateIds, setLateIds] = useState(() => readScreen(lateName) || [])      // guests on the late list are counted there, not under Arriving
  const [showLate, setShowLate] = useState(false)
  const phone = useIsMobile()
  useEffect(() => { getToday(property.id).then((x) => { setB(x); setErr(''); writeScreen(name, x) }).catch((e) => setErr(hospError(e))) }, [property.id, refreshKey, name])
  useEffect(() => { if (b) onUsage(b.in_house, b.units) }, [b, onUsage])
  useEffect(() => { getLateArrivals(property.id).then((x) => { const ids = (x.rows || []).map((r) => r.id); setLateIds(ids); writeScreen(lateName, ids) }).catch(() => {}) }, [property.id, refreshKey, lateName])
  if (err && !b) return <div style={{ padding: 14 }}><div style={errBox} role="alert">{err}</div></div>
  if (!b) return <div style={{ padding: 18, color: ds.gray }}><Loading list /></div>
  return (
    <div>
      <style>{'.rs-alerts{display:grid;gap:12px;padding:12px;border-bottom:1px solid ' + ds.border + '}.rs-alerts:empty{display:none}'}</style>
      <div className="rs-alerts">
      {err && <div style={errBox} role="alert">{err}</div>}
      {counts?.group_holds_ended > 0 && (
        <div role="status" style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', background: '#FBE4E4', border: '1px solid #F2B8B8', borderRadius: 12, padding: '12px 16px', fontFamily: ds.fontDm }}>
          <Chip tone="bad">Needs action</Chip>
          <span style={{ fontWeight: 600, fontSize: 15, color: '#8A1C1C' }}>{counts.group_holds_ended === 1 ? '1 group hold has ended' : `${counts.group_holds_ended} group holds have ended`} with rooms still unpaid. Rooms stay blocked until you release them.</span>
          <button type="button" style={{ ...btnP, minHeight: 40, marginLeft: 'auto' }} onClick={onReviewHolds}>Review them</button>
        </div>)}
      {canManage && <DiscountApprovals property={property} signal={`${counts?.discount_approvals}/${counts?.order_changes}`} onChanged={onChanged} />}
      {canManage && <CompApprovals property={property} signal={counts} onChanged={onChanged} />}
      <GuestCalls property={property} scope="reception" setErr={setErr} signal={counts?.reception_calls} />
      </div>
      <TodayBoard board={b} propertyId={property.id} canAct={canAct} canManage={canManage} lateIds={lateIds} onOpen={onOpen} onOpenGroup={onOpenGroup} onChanged={onChanged}
        onShowLate={() => setShowLate(true)} toolSlot={toolSlot} />
      {showLate && (
        <Dialog title="Late arrivals" phone={phone} width={760} onClose={() => setShowLate(false)}>
          <LateArrivals property={property} canAct={canAct} refreshKey={refreshKey} onOpen={(id) => { setShowLate(false); onOpen(id) }} onChanged={onChanged} />
        </Dialog>)}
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
  const [home] = useState(() => readScreen('hotel-home'))   // RES-SPEED-1: shared with the dashboard
  const [overview, setOverview] = useState(home?.overview ?? null)
  const [properties, setProperties] = useState(home?.properties ?? [])
  const propertyId = useBranch(properties)     // BRANCHES-3a: chosen in the header
  const [nav, setNav] = useState(() => peekNav('hosp-res'))     // opened from Home with a filter or a booking
  const requestOnly = requestTabsOnly(useAuthStore.getState().user?.roles?.permissions || {})     // ROOM-REQ-1: guest-services staff see only the request tabs
  const [tab, setTab] = useState(() => (nav?.tab === 'allrequests' ? 'requests' : nav?.tab) || (requestOnly ? 'requests' : 'today'))
  const [roomsMode, setRoomsMode] = useState('now')     // now | calendar | block
  const [view, setView] = useState(() => nav?.show || 'all')
  useEffect(() => { clearNav() }, [])
  const [shortStay, setShortStay] = useState(null)     // SHORT-STAY-2: { settings, plans } of the chosen property
  const [stayKind, setStayKind] = useState('night')
  const [warn, setWarn] = useState('')
  useEffect(() => {
    let live = true
    setShortStay(null); setStayKind('night')
    if (propertyId && (tab === 'new' || tab === 'today')) getShortStay(propertyId).then((x) => { if (live) setShortStay(x) }).catch(() => {})
    return () => { live = false }
  }, [propertyId, tab === 'new'])     // eslint-disable-line react-hooks/exhaustive-deps -- read again each time New booking opens
  const counts = usePending(propertyId, overview?.can_manage ? ['desk_requests', 'reception_calls', 'discount_approvals', 'order_changes', 'group_holds_ended'] : ['desk_requests', 'reception_calls', 'group_holds_ended', 'late_arrivals'])
  const [openId, setOpenId] = useState(() => peekNav('hosp-res')?.open || null)
  const [openMode, setOpenMode] = useState(() => peekNav('hosp-res')?.mode || '')     // TODAY-DESK-1: 'checkin' opens the booking straight into the check-in form
  const [prefill, setPrefill] = useState(null)
  const [saved, setSaved] = useState(null)         // BOOKING-FLOW-1: the result of the booking just made
  const [groupId, setGroupIdState] = useState(null)
  const [groupIntent, setGroupIntent] = useState('')
  const setGroupId = (id, intent = '') => { setGroupIntent(['remind', 'release', 'pay'].includes(intent) ? intent : ''); setGroupIdState(id) }
  const [groupsView, setGroupsView] = useState('open')
  const [bump, setBump] = useState(0)
  const [err, setErr] = useState('')
  const [query, setQuery] = useState('')                    // the words typed while the Bookings list is on screen
  const [usage, setUsage] = useState(null)                  // [rooms in use, rooms]
  const [floorSlot, setFloorSlot] = useState(null)
  const [roomsSlot, setRoomsSlot] = useState(null)
  const onUsage = useCallback((a, n) => setUsage((u) => (u && u[0] === a && u[1] === n ? u : [a, n])), [])

  useEffect(() => {
    Promise.all([getOverview(), getProperties()]).then(([o, p]) => { setOverview(o); setProperties(p); if (p.length) writeScreen('hotel-home', { overview: o, properties: p }) }).catch((e) => setErr(hospError(e)))
  }, [])

  if (err && !overview) return <div style={pad}><div style={errBox} role="alert">{err}</div></div>
  if (!overview) return <div style={{ ...pad, color: ds.gray }}><Loading icon="hotel" text="Opening Reservations…" /></div>
  const property = properties.find((p) => p.id === propertyId)
  if (!property) return <div style={pad}><div style={card}>Set up your property first under Home.</div></div>

  const canManage = !!overview.can_manage
  const canAct = canManage || useAuthStore.getState().hasPermission('front_desk')
  const changed = () => setBump((n) => n + 1)
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`
  // late arrivals and ended holds show on Today and on the tabs' red numbers; only people waiting now follow you around
  const waiting = [counts.desk_requests > 0 && plural(counts.desk_requests, 'guest request waiting', 'guest requests waiting'),
    counts.reception_calls > 0 && plural(counts.reception_calls, 'guest asking for reception', 'guests asking for reception'),
    canManage && counts.discount_approvals > 0 && plural(counts.discount_approvals, 'discount to approve', 'discounts to approve'),
    canManage && counts.order_changes > 0 && plural(counts.order_changes, 'order change to approve', 'order changes to approve')].filter(Boolean)
  const filtering = tab === 'bookings' || tab === 'topups'
  const showRequests = canAct || requestOnly     // SERVICES-1: every plan records laundry and services at the desk
  const openTab = (id) => { setNav(null); setTab(id); setPrefill(null); setQuery(''); if (id === 'rooms') setRoomsMode('now'); if (id === 'bookings') { setView('all'); setGroupsView('open') } }
  const openBooking = (id, mode = '') => { setOpenMode(typeof mode === 'string' ? mode : ''); setOpenId(id) }

  const rebook = (r) => {                                  // REBOOK-1: New booking with this guest already filled in
    setOpenId(null); setGroupId(null); setSaved(null); setNav(null); setQuery(''); setPrefill({ guest: guestFrom(r) }); setTab('new'); window.scrollTo({ top: 0 })
  }

  return (
    <div style={pad}>
      <NavSections value={tab} onChange={openTab} groups={[{ items: requestOnly ? [
        { key: 'requests', label: 'Requests', icon: ConciergeBell, n: counts.desk_requests || 0 },
      ] : [
        { key: 'today', label: 'Front desk', icon: Sun, n: (counts.reception_calls || 0) + (counts.late_arrivals || 0) },
        { key: 'bookings', label: 'All bookings', icon: CalendarCheck, n: counts.group_holds_ended || 0 },        // NAV-ORDER-1: Front desk, All bookings, Rooms, Requests, Top-ups
        { key: 'rooms', label: 'Rooms', icon: BedDouble },
        ...(canAct ? [{ key: 'guests', label: 'Guests', icon: Users }] : []),
        ...(showRequests ? [{ key: 'requests', label: 'Requests', icon: ConciergeBell, n: counts.desk_requests || 0 }] : []),
        ...(canAct ? [{ key: 'topups', label: 'Top-ups', icon: Wallet, n: counts.topups_waiting || 0 }] : []),
      ] }]} />
      <div style={{ display: 'flex', alignItems: 'baseline', gap: '4px 12px', flexWrap: 'wrap', marginBottom: isMobile ? 12 : 16 }}>
        <h1 style={{ margin: 0, fontSize: 22, color: ds.dark }}>Reservations</h1>
        <span style={{ color: ds.gray, fontSize: 14 }}>{niceDay(isoToday())} · {property.name}{usage && !isMobile ? ` · ${usage[0]} of ${usage[1]} rooms in use` : ''}</span>
      </div>
      {tab === 'new' && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 16, flexWrap: 'wrap' }}>
          <button type="button" style={{ ...btnG, minHeight: 40 }} onClick={() => { setTab('today'); setPrefill(null); setSaved(null) }}><ArrowLeft size={16} aria-hidden="true" />Front desk</button>
          <h2 style={{ margin: 0, fontSize: 20, color: ds.dark }}>New booking</h2>
          {prefill?.guest && !saved && <span style={{ color: ds.gray, fontSize: 14 }}>For {prefill.guest.guest_name || 'a returning guest'}{prefill.guest.guest_phone ? ` · ${prefill.guest.guest_phone}` : ''} at {property.name}. Choose the dates and room.</span>}
        </div>)}
      {tab !== 'today' && tab !== 'requests' && tab !== 'new' && !requestOnly && waiting.length > 0 && (
        <div role="status" style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', background: '#FFF1D6', border: '1px solid #F0D9A0', borderRadius: 12, padding: '10px 16px', marginBottom: 12, fontFamily: ds.fontDm }}>
          <Chip tone="warn">Needs you now</Chip>
          <span style={{ fontWeight: 600, fontSize: 15, color: '#5E3C00' }}>{waiting.join(' · ')}</span>
          <button type="button" style={{ ...btnG, minHeight: 40, marginLeft: 'auto' }} onClick={() => { setTab(counts.desk_requests > 0 && showRequests ? 'requests' : 'today'); setPrefill(null) }}>{counts.desk_requests > 0 && showRequests ? 'Open requests' : 'Go to Front desk'}</button>
        </div>)}

      {tab !== 'new' && requestOnly && (
        <div style={{ background: '#fff', border: `1px solid ${ds.border}`, borderRadius: 14 }}>
          {tab === 'requests' && <RequestsScreen key={property.id} property={property} properties={properties} canManage={canManage} refreshKey={bump} onChanged={changed} openCount={counts.desk_requests || 0} />}
        </div>)}
      {tab !== 'new' && !requestOnly && (
        <div style={{ background: '#fff', border: `1px solid ${ds.border}`, borderRadius: 14 }}>
          {/* TOOLBAR-1: the tabs, the search and New booking sit on the list itself and stay put from tab to tab */}
          <div style={bar(isMobile)}>
            {isMobile && <Segmented tabs label="Reservations" grow={isMobile} value={tab} onChange={openTab}
              items={[['today', 'Front desk', <Badge key="n" n={(counts.reception_calls || 0) + (counts.late_arrivals || 0)} />], ['bookings', 'All bookings', <Badge key="n" n={counts.group_holds_ended || 0} />], ['rooms', 'Rooms'], ...(canAct ? [['guests', 'Guests']] : []), ...(showRequests ? [['requests', 'Requests', <Badge key="r" n={counts.desk_requests || 0} />]] : []), ...(canAct ? [['topups', 'Top-ups', <Badge key="n" n={counts.topups_waiting || 0} />]] : [])]} />}
            <ReservationSearch key={property.id} property={property} canAct={canAct} refreshKey={bump} onOpen={openBooking}
              filtering={filtering} value={filtering ? query : undefined} onType={filtering ? setQuery : undefined} placeholder={isMobile ? 'Search guest or room' : undefined} />
            {tab === 'today' && <span ref={setFloorSlot} style={{ display: 'contents' }} />}
            {canAct && <button type="button" aria-label="New booking" style={{ ...btnP, minHeight: 42, ...(isMobile ? { width: 44, padding: 0, justifyContent: 'center' } : {}) }} onClick={() => { setPrefill(null); setSaved(null); setTab('new') }}><Plus size={18} aria-hidden="true" />{!isMobile && 'New booking'}</button>}
          </div>

          {tab === 'today' && <TodayTab key={property.id} property={property} refreshKey={bump} onOpen={openBooking} counts={counts} canAct={canAct} canManage={canManage} onChanged={changed} toolSlot={floorSlot} onUsage={onUsage} onOpenGroup={setGroupId} onReviewHolds={() => { setGroupsView('ended'); setView('groups'); setTab('bookings') }} />}
          {tab === 'guests' && <GuestsTab onOpen={(id, pid) => { if (pid !== property.id) useBranchStore.getState().setBranch(pid); openBooking(id) }} onRebook={canAct ? rebook : undefined} />}
          {tab === 'rooms' && roomsMode !== 'block' && (
            <div style={bar(isMobile)}>
              <Segmented label="Show rooms" items={[['now', 'Now'], ['calendar', 'Calendar']]} value={roomsMode} onChange={setRoomsMode} />
              <span ref={setRoomsSlot} style={{ display: 'flex', flex: '1 0 auto', minWidth: isMobile ? '100%' : 0, maxWidth: '100%', order: isMobile ? 2 : 0 }} />
              <button type="button" style={{ ...btnG, minHeight: 36, marginLeft: 'auto' }} onClick={() => setRoomsMode('block')}>Block a room</button>
            </div>)}
          {tab === 'rooms' && roomsMode === 'now' && <RoomsBoard onRebook={canAct ? rebook : undefined} key={`${property.id}-${nav?.filter || ''}`} property={property} initialFilter={nav?.filter || 'all'} canManage={canManage} canAct={canAct} toolSlot={roomsSlot} onUsage={onUsage} />}
          {tab === 'rooms' && roomsMode === 'calendar' && <div style={{ padding: isMobile ? 10 : 14 }}><ReservationCalendar key={property.id} property={property} refreshKey={bump} onOpen={openBooking}
            onBookFrom={(day, unit) => { if (!canAct || day < isoToday()) return; setPrefill({ check_in: day, check_out: addDays(day, 1), unit }); setTab('new') }} /></div>}
          {tab === 'rooms' && roomsMode === 'block' && <div style={{ display: 'grid', gap: 12, padding: isMobile ? 10 : 14 }}>
            <div><button type="button" style={{ ...btnG, minHeight: 40 }} onClick={() => setRoomsMode('now')}><ArrowLeft size={16} aria-hidden="true" />Rooms</button></div>
            <BlocksTab key={property.id} property={property} canManage={canManage} />
          </div>}
          {tab === 'requests' && showRequests && <RequestsScreen key={property.id} property={property} properties={properties} canAct={canAct} canManage={canManage} refreshKey={bump} onChanged={changed} openCount={counts.desk_requests || 0} />}
          {tab === 'topups' && canAct && <TopupsTab key={property.id} property={property} canAct={canAct} refreshKey={bump} q={query} onOpen={openBooking} onChanged={changed} />}
          {tab === 'bookings' && <BookingsTab key={property.id} property={property} view={view} setView={setView} initial={nav} groupsView={groupsView} canAct={canAct} refreshKey={bump} q={query} onClearSearch={() => setQuery('')} onOpen={openBooking} onOpenGroup={setGroupId} onChanged={changed} />}
        </div>)}
      {tab === 'new' && canAct && !saved && (
        <div style={{ marginBottom: 14 }}><Segmented label="Kind of booking" items={[['night', 'Nights'], ...(shortStay?.settings.short_stay_enabled && shortStay.plans.length > 0 ? [['hours', 'Short stay (hours)']] : []), ['long', 'Long stay (no end date)']]} value={stayKind} onChange={setStayKind} /></div>)}
      {tab === 'new' && canAct && !saved && stayKind === 'long' && <LongStayForm key={property.id} property={property} canManage={canManage} prefill={prefill}
        onBooked={(r, w) => { changed(); setPrefill(null); setWarn(w); setStayKind('night'); setTab('today'); openBooking(r.id); window.scrollTo({ top: 0 }) }} />}
      {tab === 'new' && canAct && !saved && stayKind === 'hours' && shortStay && <ShortStayForm key={property.id} prefill={prefill} property={property} plans={shortStay.plans} settings={shortStay.settings}
        onBooked={(r, w) => { changed(); setPrefill(null); setWarn(w); setTab('today'); openBooking(r.id); window.scrollTo({ top: 0 }) }} />}
      {warn && <div style={{ ...errBox, marginTop: 10 }} role="alert">{warn} <button type="button" style={{ ...btnG, minHeight: 32, marginLeft: 8 }} onClick={() => setWarn('')}>Close</button></div>}
      {tab === 'new' && canAct && !saved && stayKind === 'night' && <BookingForm key={`${property.id}-${prefill?.check_in || ''}-${prefill?.unit?.id || ''}`} property={property} prefill={prefill}
        onBooked={(r) => { changed(); setPrefill(null); setSaved(r); window.scrollTo({ top: 0 }) }} />}
      {tab === 'new' && canAct && saved && <BookingSaved result={saved}
        onOpen={(id) => { setSaved(null); setTab('today'); openBooking(id) }}
        onOpenGroup={() => { const g = saved.group; setSaved(null); setTab('today'); setGroupId(g?.id || null) }}
        onPay={() => { const r = saved; setSaved(null); setTab('today'); if (r.group) setGroupId(r.group.id); else openBooking(r.reservations[0].id) }}
        onAnother={() => setSaved(null)} onToday={() => { setSaved(null); setTab('today') }} />}

      {openId && <ReservationDetail key={`${openId}-${openMode}`} id={openId} initialMode={openMode} canAct={canAct} canManage={canManage} onClose={() => setOpenId(null)} onChanged={changed} onRebook={canAct ? rebook : undefined}
        onOpenGroup={(gid) => { setOpenId(null); setGroupId(gid) }} />}
      {groupId && <BookingGroupPanel key={`${groupId}-${groupIntent}`} intent={groupIntent} groupId={groupId} propertyId={property.id} canAct={canAct} onClose={() => setGroupId(null)} onChanged={changed}
        onOpenBooking={(id) => { setGroupId(null); openBooking(id) }} />}
    </div>
  )
}

/**
 * frontend/src/modules/hospitality/TodayBoard.jsx
 * TODAY-3 — the front desk's day as three compact lists: Leaving, Arriving, Staying on (one list at a time on narrow screens).
 * TODAY-4 — kept quiet on purpose: a guest line has no button at rest (it appears under the pointer), the room has its own
 * column (numbers or names), red only means late or money due from someone leaving. Clicking a line opens every action by
 * name. Late guests and blocked rooms come first.
 */
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowLeftRight, Banknote, CalendarDays, ChevronDown, ChevronRight, ChevronUp, ExternalLink, LogIn, LogOut, Plus, UserX, Users, XCircle } from 'lucide-react'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { btnP, btnG, nairaShort } from '../inventory/stockUi'
import { roomLinkNote, roomPinNote } from './bookingsLogic'
import PinRequests from './PinRequests'
import { checkInGuest, checkOutGuest, errorCode, hospError, niceDay, toNaira } from '../../services/hospitality.service'
import { MinibarAsk } from './MinibarCheck'
import RoomChecks from './RoomChecks'   // CAUTION-1
import { useHotelHas } from '../../utils/hotelPlan'   // PLAN-HOTEL-1
import StatementSend from './StatementSend'
import { Dialog } from './BookingScreenParts'
import ShortStayDesk from './ShortStayDesk'     // SHORT-STAY-2b
import MyDayStrip from './MyDay'   // MY-DAY-1
import { arriving, floorsOf, isBlocked, isOverdue, leaving, staying } from './todayLogic'
import { isHours, clockText, timeRange, stayRange, minutesOver, overText } from './shortStayLogic'

const OWES = '#9B1C1C'
const BLUE_INK = '#1B43B8'
const TONE = { bad: OWES, warn: '#7A5300', plain: ds.gray }
const LINE = '#EEF0F4'
const LONG_LIST = 8       // filters only appear once a list is longer than this
const owed = (r) => Number(r.balance_kobo) || 0
const money = (k) => nairaShort(toNaira(k))
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const daysBetween = (a, b) => Math.round((new Date(`${b}T12:00:00`) - new Date(`${a}T12:00:00`)) / 86400000)
const timeOf = (iso) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
const BLOCK_WHY = { cleaning: 'Room being cleaned', occupied: 'Earlier guest still in', out_of_service: 'Room out of service' }
const BLOCK_HELP = {
  cleaning: (m) => (m ? 'The room is not ready. You can check in with a reason.' : 'The room is not ready. Ask housekeeping or a manager.'),
  occupied: () => 'The earlier guest has not checked out yet.',
  out_of_service: () => 'The room is out of service. Move the guest to another room.',
}

/** What the second line of a guest says, and how loudly. */
function statusOf(kind, r, ctx) {
  if (kind === 'leaving') {
    const waits = ctx.waiting.get(String(r.unit_id))
    if (isHours(r)) {                                             // SHORT-STAY-2
      if (isOverdue(r, ctx.today)) return [`${overText(minutesOver(r))}${waits ? ` · ${waits} waits` : ''}`, 'bad']
      return [`Short stay · ends ${clockText(r.end_at)}`, waits ? 'warn' : 'plain']
    }
    if (isOverdue(r, ctx.today)) return [`${plural(daysBetween(r.check_out, ctx.today), 'day')} late${waits ? ` · ${waits} waits` : ''}`, 'bad']
    if (waits) return [`${waits} is waiting for this room`, 'warn']
    if (r.minibar?.state === 'asked') return ['Mini-bar check asked', 'plain']
    if (r.minibar?.state === 'can_ask') return ['Mini-bar not checked', 'plain']
    if (r.balance_kobo === 0) return ['Ready to check out', 'plain']
    return [owed(r) > 0 ? 'Owes at check-out' : 'Due out today', 'plain']
  }
  if (kind === 'arriving') {
    if (r.status === 'held') {
      const left = r.hold_expires_at ? Math.ceil((new Date(r.hold_expires_at).getTime() - Date.now()) / 60000) : null
      return [left > 0 ? `Paying now · held ${left} min` : 'Paying now', 'warn']
    }
    if (isBlocked(r)) return [BLOCK_WHY[r.room_state], 'warn']
    const bits = [isHours(r) ? `Short stay ${timeRange(r)}` : r.check_in < ctx.today ? `Due ${niceDay(r.check_in)}` : plural(Number(r.nights) || 1, 'night'),
      r.arrive_by && r.check_in >= ctx.today && `by ${timeOf(r.arrive_by)}`, r.source === 'online' && 'Website', r.group_id && 'Group']
    return [bits.filter(Boolean).join(' · '), r.check_in < ctx.today ? 'warn' : 'plain']
  }
  if (r.open_ended) return [r.balance_kobo > 0 ? 'Long stay · owes money' : 'Long stay · no end date', r.balance_kobo > 0 ? 'warn' : 'plain']
  return [isHours(r) ? `Short stay · ends ${clockText(r.end_at)}` : `Leaves ${niceDay(r.check_out)}`, 'plain']
}

/** The likely next step and every other thing that can be done for one guest. */
function actionsFor(kind, r, ctx) {
  const { onOpen, onOpenGroup, checkOut, canAct } = ctx
  const go = (mode) => () => onOpen(r.id, mode)
  const A = {
    in: { label: 'Check in', Icon: LogIn, run: go('checkin') },
    out: { label: 'Check out', Icon: LogOut, run: () => (r.open_ended ? onOpen(r.id, 'confirmout') : ctx.askOut(r)) },
    pay: { label: 'Take payment', short: 'Collect', Icon: Banknote, run: go('pay') },
    extra: { label: 'Add extra', Icon: Plus, run: go('charge') },
    dates: { label: kind === 'arriving' ? 'Change dates' : 'Extend stay', short: 'Extend', Icon: CalendarDays, run: go('dates') },
    move: { label: 'Move room', Icon: ArrowLeftRight, run: go('move') },
    cancel: { label: 'Cancel booking', Icon: XCircle, run: go('cancel') },
    noshow: { label: 'No-show', Icon: UserX, run: go('noshow') },
    open: { label: 'Open booking', short: 'Open', Icon: ExternalLink, run: go('') },
    group: r.group_id && onOpenGroup && { label: 'Open group', Icon: Users, run: () => onOpenGroup(r.group_id) },
  }
  if (!canAct) return { primary: null, options: [A.open, A.group].filter(Boolean), send: false }
  let primary, list
  if (kind === 'leaving') {
    primary = r.balance_kobo === null || r.balance_kobo === undefined ? A.open : owed(r) > 0 ? A.pay : A.out
    list = [A.out, owed(r) > 0 && A.pay, A.dates, A.extra, A.move]
  } else if (kind === 'arriving') {
    const held = r.status === 'held'
    primary = held ? A.open : r.room_state === 'occupied' || r.room_state === 'out_of_service' ? A.move : A.in
    list = [!held && A.in, owed(r) > 0 && !held && A.pay, A.dates, A.move, A.cancel, !held && r.check_in <= ctx.today && A.noshow]
  } else {
    primary = owed(r) > 0 ? A.pay : A.extra
    list = [owed(r) > 0 && A.pay, A.extra, A.dates, A.move, { ...A.open, label: 'Check out early', Icon: LogOut }]
  }
  const options = [...list, A.open, A.group].filter((x) => x && x !== primary)
  return { primary, options, send: true }
}

/** The room, numbered or named, in a column of its own. */
const RoomName = ({ phone, muted, children }) => {
  const text = String(children)
  const word = Math.max(...text.split(/\s+/).map((w) => w.length))      // smaller type for long words, so they stay whole
  const size = muted ? 12.5 : word <= 4 ? 16 : word <= 7 ? 14 : word <= 9 ? 13 : 11.5
  return <span title={text} style={{ width: phone ? 70 : 80, flex: 'none', color: muted ? ds.gray : ds.dark, fontWeight: muted ? 600 : 800, fontSize: size, lineHeight: 1.2, overflow: 'hidden', overflowWrap: 'anywhere', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>{children}</span>
}
const nameStyle = { display: 'block', fontSize: 15, fontWeight: 600, color: ds.dark, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }
const lineStyle = (tone) => ({ display: 'block', fontSize: 13, color: TONE[tone], whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' })
const infoBtn = { flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 12, background: 'none', border: 0, padding: 0, margin: 0, textAlign: 'left', cursor: 'pointer', font: 'inherit', alignSelf: 'stretch' }
const optStyle = (phone) => ({ display: 'flex', alignItems: 'center', gap: 8, minHeight: phone ? 44 : 36, padding: '0 8px', width: '100%', background: 'none', border: 0, borderRadius: 8, cursor: 'pointer', fontFamily: ds.fontDm, fontSize: 13.5, fontWeight: 600, color: ds.dark, textAlign: 'left', whiteSpace: 'nowrap' })
const ICON = '#475467'
const rowCss = '.tb-row .tb-act{display:none}@media (hover:hover){.tb-row:hover{background:#EEF3FD}.tb-row:hover .tb-act{display:inline-flex}}.tb-row:has(:focus-visible) .tb-act{display:inline-flex}.tb-opt:hover{background:#E7EDF8!important}'

/** Red only when someone who is leaving still owes; other money is plain. */
function Money({ kobo, due }) {
  if (kobo === null || kobo === undefined) return null
  const n = Number(kobo) || 0
  if (n <= 0) return <span style={{ fontSize: 13, color: ds.gray, whiteSpace: 'nowrap' }}>Paid</span>
  return <span style={{ fontSize: 14, fontWeight: due ? 800 : 600, color: due ? OWES : ds.dark, whiteSpace: 'nowrap' }}>{money(n)}</span>
}

const Arrow = ({ open }) => (open ? <ChevronUp size={16} color="#98A2B3" aria-hidden="true" style={{ flex: 'none' }} /> : <ChevronDown size={16} color="#98A2B3" aria-hidden="true" style={{ flex: 'none' }} />)

/** One line: room, who, the money, and an arrow. The likely next step appears under the pointer. */
function Line({ room, muted, name, status, tone, amount, quick, busy, open, onToggle, phone, label }) {
  return (
    <div className={open ? undefined : 'tb-row'} style={{ display: 'flex', alignItems: 'center', gap: 12, minHeight: 64, padding: '4px 14px' }}>
      <button type="button" onClick={onToggle} aria-expanded={open} aria-label={label} style={infoBtn}>
        <RoomName phone={phone} muted={muted}>{room}</RoomName>
        <span style={{ flex: 1, minWidth: 0, display: 'block' }}><span style={nameStyle}>{name}</span><span style={lineStyle(tone)}>{status}</span></span>
      </button>
      <span style={{ flex: 'none', display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 3 }}>
        {amount}
        {!phone && !open && quick && <button type="button" className="tb-act" onClick={quick.run} disabled={busy} style={{ height: 28, alignItems: 'center', padding: '0 10px', border: 0, borderRadius: 7, background: ds.teal, color: '#fff', cursor: 'pointer', fontFamily: ds.fontDm, fontSize: 12.5, fontWeight: 700, whiteSpace: 'nowrap' }}>{busy ? 'Working…' : quick.label}</button>}
      </span>
      <button type="button" onClick={onToggle} tabIndex={-1} aria-hidden="true" style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer', display: 'flex', alignSelf: 'stretch', alignItems: 'center' }}><Arrow open={open} /></button>
    </div>)
}

const openFrame = (open) => (open ? { background: '#F5F7FB', boxShadow: `inset 3px 0 0 ${ds.teal}`, borderTop: `1px solid ${LINE}` } : { borderTop: `1px solid ${LINE}` })
const primaryStyle = (phone) => ({ ...btnP, width: '100%', minHeight: phone ? 44 : 40, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 })

function GuestLine({ kind, r: row, ctx }) {
  const mbOpen = useHotelHas('hotel_housekeeping')   // PLAN-HOTEL-1: no mini-bar prompts without it
  const r = mbOpen || !row.minibar ? row : { ...row, minibar: null }
  const key = `${kind}:${r.id}`
  const open = ctx.openKey === key
  const phone = ctx.phone
  const toggle = () => ctx.setOpenKey(open ? '' : key)
  const [status, tone] = statusOf(kind, r, ctx)
  const { primary, options, send } = actionsFor(kind, r, ctx)
  const busy = ctx.busyId === r.id
  const err = ctx.errors[r.id]
  const quick = primary && primary.label !== 'Open booking' ? { label: primary.short || primary.label, run: primary.run } : null
  return (
    <div style={openFrame(open)}>
      <Line room={r.unit_number || '–'} name={r.guest_name} status={status} tone={tone} phone={phone} open={open} onToggle={toggle} quick={quick} busy={busy}
        amount={r.status === 'held' ? null : <Money kobo={r.balance_kobo} due={kind === 'leaving'} />} />
      {err && <div role="alert" style={{ color: OWES, fontSize: 13, padding: '0 14px 8px' }}>{err}</div>}
      {open && (
        <div style={{ padding: '0 14px 12px', display: 'grid', gap: 6 }}>
          {kind === 'arriving' && r.status === 'confirmed' && isBlocked(r) && <div style={{ background: '#FFF1D6', color: '#7A5300', borderRadius: 8, padding: '6px 10px', fontSize: 13 }}>{BLOCK_HELP[r.room_state](ctx.canManage)}</div>}
          <div style={{ fontSize: 12.5, color: ds.gray }}>{[r.type_name, isHours(r) ? stayRange(r) : `${niceDay(r.check_in)} to ${niceDay(r.check_out)}`, r.guest_phone].filter(Boolean).join(' · ')}</div>
          {primary && <button type="button" onClick={primary.run} disabled={busy} style={primaryStyle(phone)}><primary.Icon size={16} aria-hidden="true" />{busy ? 'Working…' : primary.label}</button>}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', columnGap: 8, alignItems: 'start' }}>
            {options.map((o) => <button key={o.label} type="button" className="tb-opt" onClick={o.run} disabled={busy} style={optStyle(phone)}><o.Icon size={16} color={ICON} aria-hidden="true" />{o.label}</button>)}
            {send && <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, gridColumn: '1 / -1' }}><StatementSend inline reservationId={r.id} label="Send statement" triggerStyle={{ ...optStyle(phone), width: 'auto' }} /></div>}
          </div>
          {kind === 'leaving' && ctx.canAct && r.minibar && <MinibarAsk reservationId={r.id} initial={r.minibar} onAnswered={ctx.onChanged} />}
        </div>)}
    </div>)
}

function GroupLine({ g, ctx }) {
  const key = `group:${g.id}`
  const open = ctx.openKey === key || g.members.some((m) => ctx.openKey === `arriving:${m.id}`)
  const toggle = () => ctx.setOpenKey(open ? '' : key)
  const due = g.members.reduce((n, m) => n + owed(m), 0)
  const canCheck = ctx.canAct && g.ready.length > 0
  const status = [`${g.ready.length} ready`, g.blocked > 0 && `${g.blocked} blocked`].filter(Boolean).join(', ')   // the room column already says it is a group
  return (
    <div style={openFrame(open)}>
      <Line room={plural(g.members.length, 'room')} muted name={g.name} status={status} tone={g.blocked ? 'warn' : 'plain'} phone={ctx.phone} open={open} onToggle={toggle}
        amount={due > 0 ? <Money kobo={due} /> : null} quick={canCheck ? { label: `Check in ${g.ready.length}`, run: () => ctx.askGroup(g) } : null} />
      {open && (
        <div style={{ paddingLeft: 3 }}>
          <div style={{ padding: '0 14px 8px', display: 'grid', gap: 4 }}>
            {canCheck && <button type="button" onClick={() => ctx.askGroup(g)} style={primaryStyle(ctx.phone)}><LogIn size={16} aria-hidden="true" />Check in {plural(g.ready.length, 'ready room')}</button>}
            {ctx.onOpenGroup && <button type="button" className="tb-opt" onClick={() => ctx.onOpenGroup(g.id)} style={optStyle(ctx.phone)}><Users size={16} color={ICON} aria-hidden="true" />Open the whole group</button>}
          </div>
          <div style={{ background: '#fff' }}>{g.members.map((m) => <GuestLine key={m.id} kind="arriving" r={m} ctx={ctx} />)}</div>
        </div>)}
    </div>)
}

const Empty = ({ children }) => <div style={{ padding: '22px 14px', borderTop: `1px solid ${LINE}`, color: ds.gray, fontSize: 14, textAlign: 'center' }}>{children}</div>

function Column({ title, count, note, noteTone = 'plain', filters, active, onFilter, ctx, first, children }) {
  const phone = ctx.phone
  const shown = filters.filter(([id, , n]) => n > 0 || id === active)
  return (
    <section aria-label={title} style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', alignSelf: 'stretch', borderLeft: first || phone ? 0 : `1px solid ${ds.border}`, ...(phone ? {} : { maxHeight: 'max(440px, calc(100vh - 150px))' }) }}>
      {!phone && (
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, padding: '16px 14px 12px', flex: 'none' }}>
          <h2 style={{ margin: 0, fontSize: 16, color: ds.dark }}>{title}</h2><span style={{ fontSize: 16, color: ds.gray }}>{count}</span>
          <span style={{ marginLeft: 'auto', fontSize: 13, fontWeight: 600, color: TONE[noteTone] }}>{note}</span>
        </div>)}
      {count > LONG_LIST && (
        <div role="group" aria-label={`Filter ${title.toLowerCase()}`} style={{ display: 'flex', gap: 4, flexWrap: 'wrap', padding: phone ? '8px 10px' : '0 10px 8px', flex: 'none' }}>
          {shown.map(([id, label, n]) => <button key={id} type="button" aria-pressed={active === id} onClick={() => onFilter(id)}
            style={{ minHeight: phone ? 40 : 28, padding: '0 10px', borderRadius: 999, cursor: 'pointer', border: 0, background: active === id ? '#E7EEFD' : 'transparent', color: active === id ? BLUE_INK : ds.gray, fontFamily: ds.fontDm, fontSize: 12.5, fontWeight: 700, whiteSpace: 'nowrap' }}>{label} {n}</button>)}
        </div>)}
      <div style={{ flex: 1, minHeight: 0, overflowY: phone ? 'visible' : 'auto' }}>{children}</div>
    </section>)
}

export default function TodayBoard({ board: b, propertyId, canAct, canManage, lateIds, onOpen, onOpenGroup, onChanged, onShowLate, toolSlot }) {
  const phone = useIsMobile(1180)
  const surface = { background: '#fff' }
  const [openKey, setOpenKey] = useState('')
  const [floor, setFloor] = useState('')
  const [filters, setFilters] = useState({ leaving: 'all', arriving: 'all', staying: '' })
  const [list, setList] = useState('arriving')       // narrow screens show one list
  const [busyId, setBusyId] = useState('')
  const [errors, setErrors] = useState({})
  const [outGuest, setOutGuest] = useState(null)     // CHECKOUT-UNDO: guest waiting for "yes, check out"
  const [group, setGroup] = useState(null)           // group waiting for "yes, check them in"
  const [working, setWorking] = useState(false)
  const [note, setNote] = useState(null)             // { ok, text }

  useEffect(() => {
    const esc = (e) => { if (e.key === 'Escape') setOpenKey('') }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [])

  const floors = floorsOf(b)
  const pickedFloor = floors.includes(floor) ? floor : ''
  const L = leaving(b, pickedFloor, filters.leaving)
  const A = arriving(b, lateIds, pickedFloor, filters.arriving)
  const S = staying(b, pickedFloor, filters.staying)
  const waiting = new Map(b.arrivals.filter((r) => r.room_state === 'occupied').map((r) => [String(r.unit_id), String(r.guest_name || '').split(' ')[0]]))

  const checkOut = async (r) => {
    setBusyId(r.id); setErrors((e) => ({ ...e, [r.id]: '' }))
    try { await checkOutGuest(r.id); setOpenKey(''); onChanged() } catch (e) {
      if (errorCode(e) === 'MONEY_HELD') onOpen(r.id, 'holding')       // REFUND-1: the hotel holds money, so take the refund details
      else if (['ROOM_CHECK_NEEDED', 'CAUTION_CHOICE'].includes(errorCode(e))) onOpen(r.id, 'confirmout')   // CAUTION-1
      else setErrors((x) => ({ ...x, [r.id]: hospError(e) }))
    } finally { setBusyId('') }
  }
  const confirmOut = () => { const g = outGuest; setOutGuest(null); checkOut(g) }   // CHECKOUT-UNDO: one tap no longer checks out
  const checkInGroup = async () => {
    setWorking(true); setNote(null)
    let done = 0
    const failed = []
    const noLink = []
    const noPin = []
    for (const r of group.ready) {
      try { const x = await checkInGuest(r.id, {}); done += 1; if (roomLinkNote(x?.room_link)) noLink.push(r.unit_number); if (roomPinNote(x?.room_pin)) noPin.push(r.unit_number) } catch (e) { failed.push(`Room ${r.unit_number}: ${hospError(e)}`) }
    }
    setWorking(false); setGroup(null)
    setNote({ ok: failed.length === 0, text: `${plural(done, 'guest')} checked in.${failed.length ? ` Not checked in: ${failed.join(' ')}` : ''}${noLink.length ? ` No room link was emailed for room ${noLink.join(', ')}: hand over the QR card.` : ''}${noPin.length ? ` Room ${noPin.join(', ')} has no room PIN and no email: open the booking and make a PIN.` : ''}` })
    onChanged()
  }
  const ctx = { phone, today: b.date, waiting, canAct, canManage, openKey, setOpenKey, busyId, errors, askOut: setOutGuest, onOpen, onOpenGroup, onChanged, askGroup: setGroup }
  const lines = (kind, rows) => rows.map((r) => <GuestLine key={r.id} kind={kind} r={r} ctx={ctx} />)
  const setFilter = (col) => (id) => { setFilters((f) => ({ ...f, [col]: id })); setOpenKey('') }
  const lateCount = lateIds.length
  const overdue = L.filters[1][2]

  const columns = {
    leaving: (
      <Column key="leaving" first title="Leaving" count={L.count} note={overdue ? `${overdue} overdue` : ''} noteTone="bad" filters={L.filters} active={filters.leaving} onFilter={setFilter('leaving')} ctx={ctx}>
        {lines('leaving', L.needs)}
        {lines('leaving', L.rest)}
        {L.needs.length + L.rest.length === 0 && <Empty>{L.count ? 'No guests match this filter.' : 'Nobody is due to leave today.'}</Empty>}
      </Column>),
    arriving: (
      <Column key="arriving" title="Arriving" count={A.count} note={A.count ? `${plural(A.ready, 'room')} ready` : ''} filters={A.filters} active={filters.arriving} onFilter={setFilter('arriving')} ctx={ctx}>
        {lateCount > 0 && (
          <button type="button" onClick={onShowLate} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', minHeight: 44, padding: '0 14px', border: 0, borderTop: `1px solid ${LINE}`, background: 'none', color: TONE.warn, fontFamily: ds.fontDm, fontSize: 13.5, fontWeight: 700, cursor: 'pointer', textAlign: 'left' }}>
            <span>{plural(lateCount, 'late arrival')} still holding rooms</span><ChevronRight size={16} aria-hidden="true" /></button>)}
        {lines('arriving', A.needs)}
        {A.groups.map((g) => <GroupLine key={g.id} g={g} ctx={ctx} />)}
        {lines('arriving', A.rest)}
        {A.needs.length + A.rest.length + A.groups.length === 0 && <Empty>{A.count ? 'No guests match this filter.' : 'Nobody else is due to arrive today.'}</Empty>}
      </Column>),
    staying: (
      <Column key="staying" title="Staying on" count={S.count} note={S.owing ? `${S.owing} owing` : ''} filters={S.filters} active={S.active} onFilter={setFilter('staying')} ctx={ctx}>
        {lines('staying', S.rows)}
        {S.rows.length === 0 && <Empty>{S.count ? 'Nobody staying on owes money.' : 'Nobody else is staying tonight.'}</Empty>}
        {S.hidden > 0 && (
          <div style={{ padding: 14, borderTop: `1px solid ${LINE}`, textAlign: 'center' }}>
            <button type="button" style={{ ...btnG, minHeight: 36 }} onClick={() => setFilter('staying')('all')}>Show {plural(S.hidden, 'more guest')}</button>
          </div>)}
      </Column>),
  }

  return (
    <div style={{ fontFamily: ds.fontDm }}>
      <style>{rowCss}</style>
      {toolSlot && floors.length > 1 && createPortal(       // TOOLBAR-1: the floor choice sits in the toolbar with the search
        <select aria-label="Floor" value={pickedFloor} onChange={(e) => { setFloor(e.target.value); setOpenKey('') }} style={{ minHeight: 42, borderRadius: 10, border: `1px solid ${ds.border}`, padding: '0 10px', background: '#fff', color: ds.dark, fontSize: 14, fontWeight: 600, fontFamily: ds.fontDm, cursor: 'pointer' }}>
          <option value="">All floors</option>{floors.map((f) => <option key={f} value={f}>{f}</option>)}</select>, toolSlot)}
      <RoomChecks propertyId={propertyId} onChanged={onChanged} />
      {note && <div role="status" style={{ display: 'flex', gap: 10, alignItems: 'center', background: note.ok ? '#DDF3E6' : '#FBE4E4', color: note.ok ? '#136B3A' : OWES, borderRadius: 10, padding: '8px 14px', margin: '8px 10px', fontSize: 14, fontWeight: 600 }}>
        <span style={{ flex: 1 }}>{note.text}</span><button type="button" style={{ ...btnG, minHeight: 34 }} onClick={() => setNote(null)}>OK</button></div>}
      {canAct && <div style={{ padding: '10px 10px 0' }}><MyDayStrip propertyId={propertyId} refresh={b} /></div>}
      <PinRequests phone={phone} canAct={canAct} />
      <ShortStayDesk propertyId={propertyId} floor={pickedFloor} canAct={canAct} refreshKey={b} onOpen={onOpen} onChanged={onChanged} />
      {phone ? (<>
        <div role="tablist" aria-label="Lists" style={{ display: 'flex', borderBottom: `1px solid ${ds.border}` }}>
          {[['leaving', 'Leaving', L.count], ['arriving', 'Arriving', A.count], ['staying', 'Staying', S.count]].map(([id, label, n]) => <button key={id} type="button" role="tab" aria-selected={list === id} onClick={() => { setList(id); setOpenKey('') }}
            style={{ flex: 1, minHeight: 46, border: 0, borderBottom: `3px solid ${list === id ? ds.teal : 'transparent'}`, cursor: 'pointer', background: 'none', color: list === id ? ds.dark : ds.gray, fontFamily: ds.fontDm, fontSize: 14, fontWeight: 700 }}>{label} {n}</button>)}
        </div>
        <div style={{ ...surface, borderRadius: '0 0 13px 13px', overflow: 'hidden' }}>{columns[list]}</div>
      </>) : <div style={{ ...surface, display: 'flex', alignItems: 'flex-start', borderRadius: '0 0 13px 13px', overflow: 'hidden' }}>{columns.leaving}{columns.arriving}{columns.staying}</div>}
      {outGuest && (
        <Dialog title="Check out?" subtitle={outGuest.guest_name} phone={phone} width={460} onClose={() => setOutGuest(null)}>
          <p style={{ margin: 0, fontSize: 15, color: ds.dark }}>Has {outGuest.guest_name} left Room {outGuest.unit_number}?</p>
          <div style={{ display: 'flex', gap: 8, marginTop: 14, flexWrap: 'wrap' }}>
            <button type="button" style={{ ...btnP, minHeight: 44 }} onClick={confirmOut}>Yes, check out</button>
            <button type="button" style={{ ...btnG, minHeight: 44 }} onClick={() => setOutGuest(null)}>No, keep staying</button>
          </div>
        </Dialog>)}
      {group && (
        <Dialog title={`Check in ${plural(group.ready.length, 'room')}?`} subtitle={group.name} phone={phone} width={520} onClose={() => !working && setGroup(null)}>
          <p style={{ margin: '0 0 10px', color: ds.dark, fontSize: 14.5 }}>Only do this once these guests are here. Rooms: {group.ready.map((r) => r.unit_number).join(', ')}.</p>
          {group.members.length > group.ready.length && <p style={{ margin: '0 0 10px', color: ds.gray, fontSize: 13.5 }}>{plural(group.members.length - group.ready.length, 'room')} in this group {group.members.length - group.ready.length === 1 ? 'is' : 'are'} not ready and will be left.</p>}
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" style={{ ...btnP, minHeight: 44 }} disabled={working} onClick={checkInGroup}><LogIn size={16} aria-hidden="true" />{working ? 'Checking in…' : `Check in ${group.ready.length}`}</button>
            <button type="button" style={{ ...btnG, minHeight: 44 }} disabled={working} onClick={() => setGroup(null)}>Back</button>
          </div>
        </Dialog>)}
    </div>
  )
}

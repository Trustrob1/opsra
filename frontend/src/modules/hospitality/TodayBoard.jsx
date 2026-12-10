/**
 * frontend/src/modules/hospitality/TodayBoard.jsx
 * TODAY-3 — the front desk's day as three compact lists: Leaving, Arriving, Staying on (one list at a time on narrow screens).
 * Each guest is one line with the likely next step. The arrow (or the line itself) opens every other thing that can be done,
 * by name. Guests who need someone now are pinned at the top of their list.
 */
import { useEffect, useState } from 'react'
import { ArrowLeftRight, Banknote, CalendarDays, ChevronDown, ChevronRight, ChevronUp, ExternalLink, LogIn, LogOut, Plus, UserX, Users, XCircle } from 'lucide-react'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { btnP, btnG, nairaShort } from '../inventory/stockUi'
import { checkInGuest, checkOutGuest, hospError, niceDay, toNaira } from '../../services/hospitality.service'
import { MinibarAsk } from './MinibarCheck'
import StatementSend from './StatementSend'
import { Dialog } from './BookingScreenParts'
import { arriving, floorsOf, isBlocked, isOverdue, leaving, staying } from './todayLogic'

const OWES = '#9B1C1C'
const BLUE_INK = '#1B43B8'
const TONE = { ok: '#136B3A', bad: OWES, warn: '#7A5300', plain: ds.gray }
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
    if (isOverdue(r, ctx.today)) return [`${plural(daysBetween(r.check_out, ctx.today), 'day')} overdue${waits ? ` · ${waits} waits` : ''}`, 'bad']
    if (waits) return [`${waits} is waiting for this room`, 'warn']
    if (r.minibar?.state === 'asked') return ['Mini-bar check asked', 'plain']
    if (r.minibar?.state === 'can_ask') return ['Mini-bar not checked', 'plain']
    if (r.balance_kobo === 0) return ['Ready to check out', 'ok']
    return [owed(r) > 0 ? 'Owes at check-out' : 'Due out today', 'plain']
  }
  if (kind === 'arriving') {
    if (r.status === 'held') {
      const left = r.hold_expires_at ? Math.ceil((new Date(r.hold_expires_at).getTime() - Date.now()) / 60000) : null
      return [left > 0 ? `Paying now · held ${left} min` : 'Paying now', 'warn']
    }
    if (isBlocked(r)) return [BLOCK_WHY[r.room_state], 'warn']
    const bits = [r.check_in < ctx.today ? `Due ${niceDay(r.check_in)}` : plural(Number(r.nights) || 1, 'night'),
      r.arrive_by && r.check_in >= ctx.today && `by ${timeOf(r.arrive_by)}`, r.source === 'online' && 'Website', r.group_id && 'Group']
    return [bits.filter(Boolean).join(' · '), r.check_in < ctx.today ? 'warn' : 'plain']
  }
  return [`Leaves ${niceDay(r.check_out)}`, 'plain']
}

/** The likely next step and every other thing that can be done for one guest. */
function actionsFor(kind, r, ctx) {
  const { onOpen, onOpenGroup, checkOut, canAct } = ctx
  const go = (mode) => () => onOpen(r.id, mode)
  const A = {
    in: { label: 'Check in', Icon: LogIn, run: go('checkin') },
    out: { label: 'Check out', Icon: LogOut, run: () => checkOut(r) },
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

const tagStyle = (long) => ({ width: 46, height: 36, flex: 'none', borderRadius: 8, background: '#EEF1F7', color: ds.dark, display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, fontSize: long ? 11 : 14, overflow: 'hidden', textAlign: 'center', lineHeight: 1.1 })
const nameStyle = { fontSize: 14, fontWeight: 700, color: ds.dark, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }
const lineStyle = (tone) => ({ fontSize: 12.5, color: TONE[tone], fontWeight: tone === 'plain' ? 400 : 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' })
const infoBtn = { flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 8, background: 'none', border: 0, padding: 0, margin: 0, textAlign: 'left', cursor: 'pointer', font: 'inherit', alignSelf: 'stretch' }
const optStyle = (phone) => ({ ...btnG, minHeight: phone ? 44 : 36, padding: '0 10px', fontSize: 13, justifyContent: 'flex-start', gap: 7, display: 'flex', alignItems: 'center', whiteSpace: 'nowrap', width: '100%' })

function Money({ r }) {
  if (r.status === 'held' || r.balance_kobo === null || r.balance_kobo === undefined) return null
  return <span style={{ fontSize: 13, fontWeight: 800, color: owed(r) > 0 ? OWES : TONE.ok, whiteSpace: 'nowrap' }}>{owed(r) > 0 ? money(r.balance_kobo) : 'Paid'}</span>
}

/** The main button joined to the arrow that opens the rest. */
function Split({ label, run, busy, open, onToggle, who, strong }) {
  const base = { height: 34, boxSizing: 'border-box', fontFamily: ds.fontDm, fontSize: 13, fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0 }
  const border = `1px solid ${strong ? ds.teal : '#C9CFDA'}`
  return (
    <span style={{ display: 'flex', flex: 'none' }}>
      <button type="button" onClick={run} disabled={busy} style={{ ...base, minWidth: 84, padding: '0 8px', border, borderRadius: '8px 0 0 8px', background: strong ? ds.teal : '#fff', color: strong ? '#fff' : ds.dark, opacity: busy ? 0.55 : 1, whiteSpace: 'nowrap' }}>{busy ? 'Working…' : label}</button>
      <button type="button" onClick={onToggle} aria-expanded={open} aria-label={`More options for ${who}`} title="More options"
        style={{ ...base, width: 32, border, borderLeft: strong ? '1px solid rgba(255,255,255,.45)' : border, borderRadius: '0 8px 8px 0', background: strong ? '#1F54B8' : open ? '#E7EEFD' : '#F3F6FD', color: strong ? '#fff' : BLUE_INK }}>
        {open ? <ChevronUp size={16} aria-hidden="true" /> : <ChevronDown size={16} aria-hidden="true" />}</button>
    </span>)
}

function GuestLine({ kind, r, ctx }) {
  const key = `${kind}:${r.id}`
  const open = ctx.openKey === key
  const phone = ctx.phone
  const toggle = () => ctx.setOpenKey(open ? '' : key)
  const [text, tone] = statusOf(kind, r, ctx)
  const { primary, options, send } = actionsFor(kind, r, ctx)
  const busy = ctx.busyId === r.id
  const room = r.unit_number || '–'
  const err = ctx.errors[r.id]
  const frame = open ? { border: `2px solid ${ds.teal}`, borderRadius: 10, margin: 4, background: '#F3F6FD' } : { borderTop: `1px solid ${ds.border}` }
  return (
    <div style={frame}>
      <div className={open ? undefined : 'tb-line'} style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: phone ? 58 : 50, padding: open ? '2px 6px' : '2px 8px' }}>
        <button type="button" onClick={toggle} aria-expanded={open} style={infoBtn}>
          <span style={tagStyle(String(room).length > 4)}>{room}</span>
          <span style={{ flex: 1, minWidth: 0, display: 'block' }}>
            <span style={{ display: 'flex', justifyContent: 'space-between', gap: 6, alignItems: 'baseline' }}><span style={nameStyle}>{r.guest_name}</span>{!phone && <Money r={r} />}</span>
            <span style={{ ...lineStyle(tone), display: 'block' }}>{text}</span>
          </span>
          {phone && (
            <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 3, flex: 'none' }}>
              <Money r={r} />
              <span style={{ display: 'flex', alignItems: 'center', gap: 3, fontSize: 12, fontWeight: 800, color: BLUE_INK, background: '#E7EEFD', borderRadius: 999, padding: '3px 8px' }}>{open ? 'Close' : 'Options'}{open ? <ChevronUp size={12} aria-hidden="true" /> : <ChevronDown size={12} aria-hidden="true" />}</span>
            </span>)}
        </button>
        {!phone && primary && <Split label={primary.short || primary.label} run={primary.run} busy={busy} open={open} onToggle={toggle} who={r.guest_name} strong={open} />}
        {!phone && !primary && <button type="button" onClick={toggle} aria-expanded={open} aria-label={`More options for ${r.guest_name}`} title="More options" style={{ ...btnG, minHeight: 34, width: 34, padding: 0 }}>{open ? <ChevronUp size={16} aria-hidden="true" /> : <ChevronDown size={16} aria-hidden="true" />}</button>}
      </div>
      {err && <div role="alert" style={{ color: OWES, fontSize: 13, padding: '0 10px 8px' }}>{err}</div>}
      {open && (
        <div style={{ padding: '2px 8px 10px', display: 'grid', gap: 6 }}>
          {kind === 'arriving' && r.status === 'confirmed' && isBlocked(r) && <div style={{ background: '#FFF1D6', color: '#7A5300', borderRadius: 8, padding: '6px 10px', fontSize: 13 }}>{BLOCK_HELP[r.room_state](ctx.canManage)}</div>}
          <div style={{ fontSize: 12.5, color: ds.gray }}>{[r.type_name, `${niceDay(r.check_in)} to ${niceDay(r.check_out)}`, r.guest_phone].filter(Boolean).join(' · ')}</div>
          {phone && primary && <button type="button" onClick={primary.run} disabled={busy} style={{ ...btnP, minHeight: 44, width: '100%', justifyContent: 'center' }}>{busy ? 'Working…' : primary.label}</button>}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 6, alignItems: 'start' }}>
            {options.map((o) => <button key={o.label} type="button" onClick={o.run} disabled={busy} style={optStyle(phone)}><o.Icon size={15} color={BLUE_INK} aria-hidden="true" />{o.label}</button>)}
            {send && <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}><StatementSend reservationId={r.id} /></div>}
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
  const primary = canCheck ? { label: `Check in ${g.ready.length}`, run: () => ctx.askGroup(g) } : ctx.onOpenGroup ? { label: 'Open group', run: () => ctx.onOpenGroup(g.id) } : null
  const sub = [plural(g.members.length, 'room'), `${g.ready.length} ready`, g.blocked > 0 && `${g.blocked} blocked`].filter(Boolean).join(' · ')
  return (
    <div style={{ borderTop: `1px solid ${ds.border}`, background: '#F3F6FD' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: ctx.phone ? 58 : 52, padding: '2px 8px' }}>
        <button type="button" onClick={toggle} aria-expanded={open} style={infoBtn}>
          <span style={{ ...tagStyle(false), background: '#E7EEFD', color: BLUE_INK }}>{g.members.length}</span>
          <span style={{ flex: 1, minWidth: 0, display: 'block' }}>
            <span style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}><span style={nameStyle}>{g.name}</span>{due > 0 && <span style={{ fontSize: 13, fontWeight: 800, color: OWES, whiteSpace: 'nowrap' }}>{money(due)}</span>}</span>
            <span style={{ ...lineStyle(g.blocked ? 'warn' : 'plain'), display: 'block' }}>Group · {sub}</span>
          </span>
        </button>
        {primary && <Split label={primary.label} run={primary.run} open={open} onToggle={toggle} who={g.name} strong={canCheck} />}
      </div>
      {open && (
        <div style={{ borderLeft: `3px solid ${ds.teal}`, background: '#fff' }}>
          {ctx.onOpenGroup && <div style={{ padding: '6px 8px', borderTop: `1px solid ${ds.border}` }}><button type="button" onClick={() => ctx.onOpenGroup(g.id)} style={{ ...optStyle(ctx.phone), width: 'auto' }}><Users size={15} color={BLUE_INK} aria-hidden="true" />Open the whole group</button></div>}
          {g.members.map((m) => <GuestLine key={m.id} kind="arriving" r={m} ctx={ctx} />)}
        </div>)}
    </div>)
}

const Band = ({ children, right, tone = 'plain' }) => {
  const [bg, fg] = tone === 'bad' ? ['#FBE4E4', OWES] : tone === 'warn' ? ['#FFF6E0', '#7A5300'] : ['#F1F3F7', ds.gray]
  return <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, padding: '5px 10px', borderTop: `1px solid ${ds.border}`, background: bg, color: fg, fontSize: 12.5, fontWeight: 800 }}><span>{children}</span><span style={{ fontWeight: 700 }}>{right}</span></div>
}
const Empty = ({ children }) => <div style={{ padding: '18px 12px', borderTop: `1px solid ${ds.border}`, color: ds.gray, fontSize: 14, textAlign: 'center' }}>{children}</div>

function Column({ title, count, sub, filters, active, onFilter, ctx, children }) {
  const phone = ctx.phone
  return (
    <section aria-label={title} style={{ flex: 1, minWidth: 0, background: '#fff', border: `1px solid ${ds.border}`, borderRadius: 12, display: 'flex', flexDirection: 'column', overflow: 'hidden', ...(phone ? {} : { maxHeight: 'max(440px, calc(100vh - 150px))' }) }}>
      <div style={{ padding: '10px 10px 8px', flex: 'none' }}>
        {!phone && (
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, marginBottom: 8 }}>
            <h2 style={{ margin: 0, fontSize: 17, color: ds.dark }}>{title}</h2><b style={{ fontSize: 17, color: BLUE_INK }}>{count}</b>
            <span style={{ fontSize: 12.5, color: ds.gray, marginLeft: 'auto' }}>{sub}</span>
          </div>)}
        <div role="group" aria-label={`Filter ${title.toLowerCase()}`} style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {filters.map(([id, label, n]) => <button key={id} type="button" aria-pressed={active === id} onClick={() => onFilter(id)}
            style={{ minHeight: phone ? 40 : 30, padding: '0 10px', borderRadius: 999, cursor: 'pointer', border: `1px solid ${active === id ? ds.teal : ds.border}`, background: active === id ? '#E7EEFD' : '#fff', color: active === id ? BLUE_INK : ds.dark, fontFamily: ds.fontDm, fontSize: 12.5, fontWeight: 700, whiteSpace: 'nowrap' }}>{label} {n}</button>)}
        </div>
      </div>
      <div style={{ flex: 1, minHeight: 0, overflowY: phone ? 'visible' : 'auto' }}>{children}</div>
    </section>)
}

export default function TodayBoard({ board: b, canAct, canManage, lateIds, onOpen, onOpenGroup, onChanged, onShowLate, onCalendar }) {
  const phone = useIsMobile(1180)
  const [openKey, setOpenKey] = useState('')
  const [floor, setFloor] = useState('')
  const [filters, setFilters] = useState({ leaving: 'all', arriving: 'all', staying: '' })
  const [list, setList] = useState('arriving')       // narrow screens show one list
  const [busyId, setBusyId] = useState('')
  const [errors, setErrors] = useState({})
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
    try { await checkOutGuest(r.id); setOpenKey(''); onChanged() } catch (e) { setErrors((x) => ({ ...x, [r.id]: hospError(e) })) } finally { setBusyId('') }
  }
  const checkInGroup = async () => {
    setWorking(true); setNote(null)
    let done = 0
    const failed = []
    for (const r of group.ready) {
      try { await checkInGuest(r.id, {}); done += 1 } catch (e) { failed.push(`Room ${r.unit_number}: ${hospError(e)}`) }
    }
    setWorking(false); setGroup(null)
    setNote({ ok: failed.length === 0, text: `${plural(done, 'guest')} checked in.${failed.length ? ` Not checked in: ${failed.join(' ')}` : ''}` })
    onChanged()
  }
  const ctx = { phone, today: b.date, waiting, canAct, canManage, openKey, setOpenKey, busyId, errors, checkOut, onOpen, onOpenGroup, onChanged, askGroup: setGroup }
  const lines = (kind, rows) => rows.map((r) => <GuestLine key={r.id} kind={kind} r={r} ctx={ctx} />)
  const setFilter = (col) => (id) => { setFilters((f) => ({ ...f, [col]: id })); setOpenKey('') }
  const lateCount = lateIds.length
  const overdue = L.filters[1][2]
  const blocked = A.filters[1][2]

  const columns = {
    leaving: (
      <Column key="leaving" title="Leaving" count={L.count} sub="to check out" filters={L.filters} active={filters.leaving} onFilter={setFilter('leaving')} ctx={ctx}>
        {L.needs.length > 0 && <><Band tone="bad" right={`${overdue} overdue`}>Needs you</Band>{lines('leaving', L.needs)}</>}
        {L.rest.length > 0 && <><Band right="by room">Due out today</Band>{lines('leaving', L.rest)}</>}
        {L.needs.length + L.rest.length === 0 && <Empty>{L.count ? 'No guests match this filter.' : 'Nobody is due to leave today.'}</Empty>}
      </Column>),
    arriving: (
      <Column key="arriving" title="Arriving" count={A.count} sub={`${plural(A.ready, 'room')} ready`} filters={A.filters} active={filters.arriving} onFilter={setFilter('arriving')} ctx={ctx}>
        {lateCount > 0 && (
          <button type="button" onClick={onShowLate} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', minHeight: 40, padding: '0 10px', border: 0, borderTop: `1px solid ${ds.border}`, background: '#FFF6E0', color: '#7A5300', fontFamily: ds.fontDm, fontSize: 13, fontWeight: 800, cursor: 'pointer' }}>
            <span>{plural(lateCount, 'late arrival')} still holding rooms</span><ChevronRight size={16} aria-hidden="true" /></button>)}
        {A.needs.length > 0 && <><Band tone="bad" right={`${blocked} blocked`}>Needs you</Band>{lines('arriving', A.needs)}</>}
        {A.groups.length > 0 && <><Band right={`${A.groups.length}`}>Groups</Band>{A.groups.map((g) => <GroupLine key={g.id} g={g} ctx={ctx} />)}</>}
        {A.rest.length > 0 && <><Band right="by room">To check in</Band>{lines('arriving', A.rest)}</>}
        {A.needs.length + A.rest.length + A.groups.length === 0 && <Empty>{A.count ? 'No guests match this filter.' : 'Nobody else is due to arrive today.'}</Empty>}
      </Column>),
    staying: (
      <Column key="staying" title="Staying on" count={S.count} sub={S.owing ? `${S.owing} owing` : 'tonight'} filters={S.filters} active={S.active} onFilter={setFilter('staying')} ctx={ctx}>
        {S.rows.length > 0 && <><Band tone={S.active === 'owing' ? 'warn' : 'plain'} right={S.active === 'owing' ? 'biggest first' : 'owing first'}>{S.active === 'owing' ? 'Owing' : 'In house tonight'}</Band>{lines('staying', S.rows)}</>}
        {S.rows.length === 0 && <Empty>{S.count ? 'Nobody staying on owes money.' : 'Nobody else is staying tonight.'}</Empty>}
        {S.hidden > 0 && (
          <div style={{ margin: 10, border: '1px dashed #C9CFDA', borderRadius: 10, padding: 14, textAlign: 'center' }}>
            <div style={{ fontSize: 14, fontWeight: 700, color: ds.dark, marginBottom: 8 }}>{plural(S.hidden, 'more guest')} owing nothing</div>
            <button type="button" style={{ ...btnG, minHeight: 36 }} onClick={() => setFilter('staying')('all')}>Show all {S.count}</button>
          </div>)}
      </Column>),
  }

  return (
    <div style={{ display: 'grid', gap: 10, fontFamily: ds.fontDm }}>
      <style>{'.tb-line:hover{background:#EAF0FD}'}</style>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <button type="button" onClick={onCalendar} title="Open the calendar" style={{ background: 'none', border: 0, padding: 0, minHeight: 36, cursor: 'pointer', fontFamily: ds.fontDm, fontSize: 14, color: ds.gray }}>
          In house <b style={{ color: ds.dark }}>{b.in_house} of {b.units}</b> · {b.occupancy_percent}%</button>
        {floors.length > 1 && (
          <select aria-label="Floor" value={pickedFloor} onChange={(e) => { setFloor(e.target.value); setOpenKey('') }} style={{ minHeight: 40, borderRadius: 10, border: `1.5px solid ${ds.border}`, padding: '0 10px', fontSize: 14, fontFamily: ds.fontDm, background: '#fff' }}>
            <option value="">All floors</option>{floors.map((f) => <option key={f} value={f}>{f}</option>)}</select>)}
        <span style={{ marginLeft: 'auto', fontSize: 13, color: ds.gray }}>{phone ? 'Tap a guest for all options' : <>Click a guest, or <ChevronDown size={14} color={BLUE_INK} aria-label="the arrow" style={{ verticalAlign: 'middle' }} /> for all options</>}</span>
      </div>
      {note && <div role="status" style={{ display: 'flex', gap: 10, alignItems: 'center', background: note.ok ? '#DDF3E6' : '#FBE4E4', color: note.ok ? '#136B3A' : OWES, borderRadius: 10, padding: '8px 14px', fontSize: 14, fontWeight: 600 }}>
        <span style={{ flex: 1 }}>{note.text}</span><button type="button" style={{ ...btnG, minHeight: 34 }} onClick={() => setNote(null)}>OK</button></div>}
      {phone ? (<>
        <div role="tablist" aria-label="Lists" style={{ display: 'flex', background: '#E7E9EF', borderRadius: 10, padding: 3 }}>
          {[['leaving', 'Leaving', L.count], ['arriving', 'Arriving', A.count], ['staying', 'Staying', S.count]].map(([id, label, n]) => <button key={id} type="button" role="tab" aria-selected={list === id} onClick={() => { setList(id); setOpenKey('') }}
            style={{ flex: 1, minHeight: 44, border: 0, borderRadius: 8, cursor: 'pointer', background: list === id ? '#fff' : 'transparent', color: list === id ? ds.dark : ds.gray, fontFamily: ds.fontDm, fontSize: 14, fontWeight: 700 }}>{label} {n}</button>)}
        </div>
        {columns[list]}
      </>) : <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>{columns.leaving}{columns.arriving}{columns.staying}</div>}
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

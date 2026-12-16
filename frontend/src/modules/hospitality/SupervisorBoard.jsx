/**
 * frontend/src/modules/hospitality/SupervisorBoard.jsx
 * HK-VIEW-1 - the supervisor's and manager's Rooms screen, built for hotels with many rooms.
 * List (default): one queue at a time, grouped by floor. Map: every room as a tile; a tap opens it, "Select rooms" picks several.
 * Both share the same selection, bulk assign and "share evenly". Opening a room shows its full card (all the old actions).
 */
import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, ChevronRight, List, Map as MapIcon, Search, Wrench, X } from 'lucide-react'
import { ds } from '../../utils/ds'
import { pill } from './tabPill'
import { card, inp, btnP, btnG, disabled, errBox } from '../inventory/stockUi'
import { approveRoom, assignRooms, hospError } from '../../services/hospitality.service'
import { BUCKETS, inBucket, assignable, unassigned, byFloor, shareEvenly } from './supervisorLogic'
import { jobOf, JOB_WORD, JOB_FILTERS, byJob, stayText } from './stayoverLogic'

const TONE = {
  bad: ['#9B1C1C', '#FBE4E4'], warn: ['#7A4E00', '#FFF1D1'], info: ['#1B43B8', '#E0EAFF'], insp: ['#55329E', '#EDE4FF'], ok: ['#136B3A', '#DDF3E6'],
}
const STATUS = { dirty: ['Needs cleaning', 'warn'], cleaning: ['Being cleaned', 'info'], inspect: ['To inspect', 'insp'], clean: ['Clean', 'ok'], out_of_service: ['Out of service', 'bad'] }
const clock = (iso) => { const t = new Date(iso); return Number.isNaN(t.getTime()) ? '' : t.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) }
const remember = (k, v) => { try { window.localStorage.setItem(k, v) } catch { /* private window */ } }
const recall = (k, fallback) => { try { return window.localStorage.getItem(k) || fallback } catch { return fallback } }
const small = { ...btnG, minHeight: 36, padding: '0 12px', fontSize: 13.5 }
const plural = (n) => `${n} room${n === 1 ? '' : 's'}`

function note(u) {
  const t = u.task
  const out = []
  if (u.arrival_today) out.push('Guest arriving today')
  if (u.due_out_today) out.push('Leaving today')
  else if (u.occupied) out.push(stayText(u) || 'Guest in room')
  if (u.declined_today) out.push('Guest declined service today')
  if (u.hk_status === 'dirty' && t?.source === 'checkout' && t.created_at) out.push(`Left ${clock(t.created_at)}`)
  if (u.hk_status === 'cleaning' && t) out.push(`${t.checklist.filter((x) => x.done).length} of ${t.checklist.length} ticked`)
  if (u.hk_status === 'inspect' && t?.finished_name) out.push(`Cleaned by ${t.finished_name}${t.finished_at ? ` at ${clock(t.finished_at)}` : ''}`)
  if (u.open_issues > 0) out.push(`${u.open_issues} open problem${u.open_issues === 1 ? '' : 's'}`)
  if (t?.note) out.push(t.note)
  return out.join(' · ')
}

function Chip({ tone, children }) {
  const [fg, bg] = TONE[tone]
  return <span style={{ background: bg, color: fg, fontWeight: 700, fontSize: 12, padding: '3px 9px', borderRadius: 999, whiteSpace: 'nowrap' }}>{children}</span>
}

const initials = (name) => String(name || '').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase()
// the colour of each filter, as on the tiles: the filter row is also the key
const SWATCH = { arrivals: ['#1B43B8', '#1B43B8'], toclean: ['#FFF1D1', '#D9A441'], inspect: ['#EDE4FF', '#BCA8EA'], leaving: ['#fff', '#2467E3'], stay: ['#EEF0F4', '#C9CFDA'], ready: ['#fff', '#B9DCC7'], oos: ['#FBE4E4', '#E7B4B4'] }
const OFF = { color: '#8A93A3', background: '#F0F2F6' }

function Tile({ u, selected, selecting, dim, onClick }) {
  const [label, fg, bg, line] = u.hk_status === 'out_of_service' ? ['Out', '#9B1C1C', '#FBE4E4', '#E7B4B4']
    : u.hk_status === 'inspect' ? ['Check', '#55329E', '#EDE4FF', '#BCA8EA']
      : u.hk_status === 'cleaning' ? ['Cleaning', '#1B43B8', '#E0EAFF', '#9DB6F0']
        : u.hk_status === 'dirty' ? ['Dirty', '#6B4200', '#FFF1D1', '#D9A441']
          : u.due_out_today ? ['Due out', '#1B43B8', '#fff', '#2467E3']
            : u.occupied ? ['Stay', '#3F4656', '#EEF0F4', '#C9CFDA']
              : u.arrival_today ? ['Arrival', '#fff', '#1B43B8', '#1B43B8'] : ['Ready', '#136B3A', '#fff', '#B9DCC7']
  const who = assignable(u) ? u.task?.assigned_name : null
  const waiting = u.arrival_today && u.hk_status !== 'clean'
  const said = [`Room ${u.number}`, label, u.type_name, note(u), who].filter(Boolean).join(' · ')
  return (
    <button type="button" onClick={onClick} aria-pressed={selecting ? selected : undefined} aria-label={said} title={said}
      style={{ position: 'relative', height: 62, minWidth: 80, padding: '0 10px', borderRadius: 10, background: bg, color: fg, border: selected ? '3px solid #0F1B2D' : `1.5px solid ${line}`, cursor: 'pointer', opacity: dim ? 0.3 : 1, fontFamily: ds.fontDm, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', lineHeight: 1.25, whiteSpace: 'nowrap' }}>
      <b style={{ fontSize: 16 }}>{u.number}</b>
      <span style={{ fontSize: 12, fontWeight: 700 }}>{label}</span>
      {who && <span aria-hidden="true" style={{ position: 'absolute', top: -8, right: -7, minWidth: 24, height: 24, borderRadius: '50%', background: '#0F1B2D', color: '#fff', fontSize: 10.5, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', border: '2px solid #fff' }}>{initials(who)}</span>}
      {u.open_issues > 0 && <Wrench size={13} aria-hidden="true" style={{ position: 'absolute', top: 5, left: 6, color: '#C53030' }} />}
      {waiting && <span aria-hidden="true" style={{ position: 'absolute', bottom: 5, right: 6, width: 9, height: 9, borderRadius: '50%', background: '#C53030' }} />}
    </button>
  )
}

export default function SupervisorBoard({ board, staff, isMobile, slot, reload, setErr, err, renderRoom }) {
  const units = board.units
  const [view, setView] = useState(() => recall('opsra.hk.view', 'list'))
  const [bucket, setBucket] = useState(() => (units.some((u) => u.hk_status === 'inspect') ? 'inspect' : 'toclean'))
  const [mapBucket, setMapBucket] = useState('')
  const [onlyWork, setOnlyWork] = useState(false)
  const [job, setJob] = useState('all')                // STAYOVER-1: all, check-out, stay-over, declined
  const [onlyFree, setOnlyFree] = useState(false)
  const [q, setQ] = useState('')
  const [person, setPerson] = useState('')
  const [closed, setClosed] = useState(() => new Set())
  const [picked, setPicked] = useState(() => new Set())
  const [duty, setDuty] = useState({})        // personId -> in or out of "share evenly", when the supervisor changed it
  const [added, setAdded] = useState([])
  const [openId, setOpenId] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [selecting, setSelecting] = useState(false)     // map: a tap picks rooms instead of opening them
  const [panel, setPanel] = useState(() => recall('opsra.hk.panel', 'open'))

  useEffect(() => {
    if (!openId) return undefined
    const onKey = (e) => { if (e.key === 'Escape') setOpenId('') }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [openId])

  const names = useMemo(() => Object.fromEntries(staff.map((s) => [s.id, s.name])), [staff])
  const progress = useMemo(() => Object.fromEntries((board.cleaners || []).map((c) => [c.id, c])), [board.cleaners])
  const team = useMemo(() => staff.filter((s) => s.cleaner || progress[s.id] || added.includes(s.id))
    .map((s) => ({ ...s, done: progress[s.id]?.done || 0, left: progress[s.id]?.left || 0, on: duty[s.id] ?? !!(s.cleaner || added.includes(s.id) || progress[s.id]?.left) })),
  [staff, progress, added, duty])
  const onDuty = team.filter((p) => p.on)

  const selected = units.filter((u) => picked.has(u.id) && assignable(u))
  const free = units.filter(unassigned)
  const floors = board.floors || []
  const term = q.trim().toLowerCase()
  const matches = (u) => String(u.number).toLowerCase().includes(term) || String(u.task?.assigned_name || '').toLowerCase().includes(term)
  const queue = byJob(job === 'declined' && !term && !person ? units : units.filter((u) => (term ? matches(u) : person ? u.task?.assigned_to === person : inBucket(bucket, u))), job)
  const noCleaner = queue.filter(unassigned).length
  const listUnits = onlyFree && noCleaner ? queue.filter(unassigned) : queue
  const heading = term ? `Search: ${q.trim()}` : person ? `Rooms for ${names[person] || 'this person'}` : job === 'declined' ? 'Guest declined service today' : BUCKETS.find(([k]) => k === bucket)[1]

  const flip = (ids, on) => setPicked((s) => { const n = new Set(s); ids.forEach((id) => (on ? n.add(id) : n.delete(id))); return n })
  const choose = (key) => { setBucket(key); setPerson(''); setQ(''); setOnlyFree(false) }
  const show = (v) => { setView(v); remember('opsra.hk.view', v); setSelecting(v === 'map' && picked.size > 0) }
  const stopSelecting = () => { setSelecting(false); setPicked(new Set()) }
  const togglePanel = () => setPanel((v) => { const next = v === 'open' ? 'closed' : 'open'; remember('opsra.hk.panel', next); return next })

  const send = async (items, said) => {
    if (!items.length) return
    setBusy(true); setErr(''); setMsg('')
    try {
      const r = await assignRooms(items)
      stopSelecting()
      setMsg(r.skipped.length ? `${r.assigned} assigned. ${r.skipped.length} could not be: ${r.skipped[0].message}` : said)
      reload()
    } catch (e) { setErr(hospError(e)) } finally { setBusy(false) }
  }
  const giveTo = (userId) => send(selected.map((u) => ({ unit_id: u.id, user_id: userId })),
    userId ? `${plural(selected.length)} given to ${names[userId]}.` : `Cleaner removed from ${plural(selected.length)}.`)
  const share = (rooms) => {
    const moving = new Set(rooms.map((u) => u.id))
    const load = {}
    units.forEach((u) => { if (!moving.has(u.id) && assignable(u) && u.task?.assigned_to) load[u.task.assigned_to] = (load[u.task.assigned_to] || 0) + 1 })
    send(shareEvenly(rooms, onDuty.map((p) => p.id), load, floors), `${plural(rooms.length)} shared among ${onDuty.length}.`)
  }
  const approve = async (u) => {
    setBusy(true); setErr(''); setMsg('')
    try { await approveRoom(u.id); setMsg(`Room ${u.number} approved.`); reload() } catch (e) { setErr(hospError(e)) } finally { setBusy(false) }
  }

  const quick = [...onDuty].sort((a, b) => a.left - b.left).slice(0, 2)
  const bar = selected.length > 0 && (
    <div style={{ position: 'sticky', bottom: 8, zIndex: 5, background: '#0F1B2D', color: '#fff', borderRadius: 12, padding: '10px 14px', display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
      <b>{selected.length} selected</b>
      <button type="button" onClick={stopSelecting} style={{ background: 'none', border: 0, color: '#C9D4EA', textDecoration: 'underline', cursor: 'pointer', fontFamily: ds.fontDm }}>Clear</button>
      <span style={{ marginLeft: 'auto', fontSize: 14 }}>Assign to</span>
      {quick.map((p) => <button key={p.id} type="button" style={disabled(small, busy)} disabled={busy} onClick={() => giveTo(p.id)}>{p.name}</button>)}
      <select aria-label="Assign selected rooms to someone else" disabled={busy} value="" onChange={(e) => { if (e.target.value) giveTo(e.target.value === 'none' ? null : e.target.value) }}
        style={{ ...inp, width: 160, minHeight: 36 }}>
        <option value="">Someone else…</option>{staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}<option value="none">Nobody (remove)</option></select>
      {onDuty.length > 1 && selected.length > 1 && <button type="button" style={disabled({ ...btnP, minHeight: 36 }, busy)} disabled={busy} onClick={() => share(selected)}>Share {selected.length} evenly</button>}
    </div>
  )

  const people = panel !== 'open' ? (
    <button type="button" aria-expanded="false" onClick={togglePanel} style={{ ...small, minHeight: 40, justifySelf: 'start' }}><ChevronLeft size={16} aria-hidden="true" />Cleaners</button>
  ) : (
    <div style={{ ...card, padding: 12, display: 'grid', gap: 8, alignContent: 'start' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <b style={{ color: ds.dark }} title="Ticked people get rooms when you share evenly. Tap a name to see their rooms.">Cleaners today</b>
        <button type="button" aria-expanded="true" aria-label="Hide cleaners" onClick={togglePanel} style={{ background: 'none', border: 0, cursor: 'pointer', color: ds.gray, minWidth: 32, minHeight: 32, padding: 0 }}><ChevronRight size={18} aria-hidden="true" /></button>
      </div>
      {team.length === 0 && <div style={{ color: ds.gray, fontSize: 13.5 }}>No cleaners yet. Add someone below.</div>}
      {team.map((p) => (
        <div key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 8, borderRadius: 10, background: person === p.id ? ds.mint : 'transparent', padding: '2px 0' }}>
          {(team.length > 1 || !p.on) && <input type="checkbox" aria-label={`${p.name} takes part in sharing`} checked={p.on} onChange={(e) => setDuty((d) => ({ ...d, [p.id]: e.target.checked }))} style={{ width: 18, height: 18, flex: 'none' }} />}
          <span aria-hidden="true" style={{ width: 28, height: 28, flex: 'none', borderRadius: '50%', background: '#0F1B2D', color: '#fff', fontSize: 11, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{initials(p.name)}</span>
          <button type="button" aria-pressed={person === p.id} onClick={() => { setPerson(person === p.id ? '' : p.id); setQ(''); show('list') }}
            style={{ flex: 1, minWidth: 0, background: 'none', border: 0, padding: '4px 0', cursor: 'pointer', textAlign: 'left', fontFamily: ds.fontDm, color: ds.dark }}>
            <span style={{ display: 'flex', justifyContent: 'space-between', gap: 6, fontSize: 14 }}><b style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.name}</b><span style={{ color: ds.gray, whiteSpace: 'nowrap' }}>{p.done}/{p.done + p.left}</span></span>
            <span style={{ display: 'block', height: 6, borderRadius: 9, background: '#E8EBF1', marginTop: 4 }}><span style={{ display: 'block', height: 6, borderRadius: 9, width: `${p.done + p.left ? Math.round((p.done * 100) / (p.done + p.left)) : 0}%`, background: ds.teal }} /></span>
          </button>
        </div>))}
      <select aria-label="Add someone to today's cleaners" value="" onChange={(e) => { const id = e.target.value; if (id) { setAdded((a) => [...a, id]); setDuty((d) => ({ ...d, [id]: true })) } }} style={{ ...inp, minHeight: 38 }}>
        <option value="">Add someone…</option>{staff.filter((s) => !team.some((p) => p.id === s.id)).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
      {free.length > 0 && (
        <button type="button" style={disabled({ ...btnG, minHeight: 40 }, busy || !onDuty.length)} disabled={busy || !onDuty.length} onClick={() => share(free)}>
          Share {free.length} unassigned</button>)}
    </div>
  )

  const listView = (
    <div style={{ ...card, padding: 0, overflow: 'clip' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', padding: '10px 14px' }}>
        <b style={{ fontSize: 16, color: ds.dark }}>{heading}</b><span style={{ color: ds.gray, fontSize: 14 }}>{plural(listUnits.length)}</span>
        {(person || term) && <button type="button" style={small} onClick={() => { setPerson(''); setQ('') }}><X size={14} aria-hidden="true" /> Clear</button>}
        {noCleaner > 0 && <button type="button" aria-pressed={onlyFree} style={{ ...small, marginLeft: 'auto', ...(onlyFree ? { background: ds.mint, borderColor: ds.teal } : {}) }} onClick={() => setOnlyFree((v) => !v)}>No cleaner ({noCleaner})</button>}
      </div>
      {listUnits.length === 0 && <div style={{ padding: 14, color: ds.gray, borderTop: `1px solid ${ds.border}` }}>No rooms here right now.</div>}
      {byFloor(listUnits, floors).map(({ floor, rooms }) => {
        const can = rooms.filter(assignable)
        const noOne = rooms.filter(unassigned).length
        const open = !closed.has(floor) || !!term
        const all = can.length > 0 && can.every((u) => picked.has(u.id))
        return (
          <section key={floor}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, minHeight: 42, padding: '0 14px', background: '#F0F2F6', borderTop: `1px solid ${ds.border}` }}>
              <input type="checkbox" aria-label={`Select all on ${floor}`} disabled={!can.length} checked={all} onChange={(e) => flip(can.map((u) => u.id), e.target.checked)} style={{ width: 18, height: 18 }} />
              <button type="button" aria-expanded={open} onClick={() => setClosed((s) => { const n = new Set(s); if (n.has(floor)) n.delete(floor); else n.add(floor); return n })}
                style={{ flex: 1, background: 'none', border: 0, textAlign: 'left', cursor: 'pointer', fontFamily: ds.fontDm, color: ds.dark, minHeight: 40 }}>
                <b>{open ? '▾' : '▸'} {floor}</b> <span style={{ color: ds.gray, fontSize: 13.5, marginLeft: 8 }}>{plural(rooms.length)}{noOne ? ` · ${noOne} with no cleaner` : ''}</span>
              </button>
            </div>
            {open && rooms.map((u) => (
              <div key={u.id} style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '6px 12px', padding: '8px 14px', borderTop: '1px solid #EEF0F4', background: picked.has(u.id) ? '#F3F7FF' : '#fff' }}>
                {assignable(u) ? <input type="checkbox" aria-label={`Select room ${u.number}`} checked={picked.has(u.id)} onChange={(e) => flip([u.id], e.target.checked)} style={{ width: 18, height: 18 }} /> : <span style={{ width: 18 }} />}
                <button type="button" onClick={() => setOpenId(u.id)} aria-label={`Open room ${u.number}`}
                  style={{ display: 'flex', alignItems: 'baseline', gap: 8, width: isMobile ? 'auto' : 190, background: 'none', border: 0, padding: 0, cursor: 'pointer', textAlign: 'left', fontFamily: ds.fontDm, minHeight: 32 }}>
                  <b style={{ fontSize: 16, color: ds.dark, textDecoration: 'underline', textDecorationColor: ds.border }}>{u.number}</b><span style={{ color: ds.gray, fontSize: 13 }}>{u.type_name}</span>
                </button>
                <span style={{ flex: isMobile ? '1 1 100%' : '1 1 150px', order: isMobile ? 1 : 0, minWidth: 0, fontSize: 13.5, color: u.arrival_today ? '#8A4B00' : '#3F4656' }}>{note(u)}</span>
                <span style={{ width: isMobile ? 'auto' : 110, order: isMobile ? 2 : 0, fontSize: 13.5, color: unassigned(u) ? '#8A5A00' : ds.dark, fontWeight: unassigned(u) ? 700 : 400 }}>{unassigned(u) ? 'No one yet' : u.task?.assigned_name || ''}</span>
                <span style={{ width: isMobile ? 'auto' : 108, marginLeft: isMobile ? 'auto' : 0, display: 'inline-flex', flexDirection: 'column', gap: 4, alignItems: 'flex-start' }}>{jobOf(u) && <Chip tone={jobOf(u) === 'stayover' ? 'warn' : 'info'}>{JOB_WORD[jobOf(u)]}</Chip>}<Chip tone={STATUS[u.hk_status]?.[1] || 'info'}>{STATUS[u.hk_status]?.[0] || u.hk_status}</Chip></span>
                {u.hk_status === 'inspect'
                  ? <button type="button" style={disabled({ ...btnP, minHeight: 36, width: 90, justifyContent: 'center' }, busy)} disabled={busy} onClick={() => approve(u)}>Approve</button>
                  : <button type="button" style={{ ...small, width: 90, justifyContent: 'center' }} onClick={() => setOpenId(u.id)}>Open</button>}
              </div>))}
          </section>)
      })}
    </div>
  )

  const mapView = (
    <div style={{ ...card, padding: '4px 16px 12px' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', columnGap: 36 }}>
        {byFloor(units, floors).map(({ floor, rooms }) => {
          const dirty = rooms.filter((u) => u.hk_status === 'dirty' || u.hk_status === 'cleaning').length
          const check = rooms.filter((u) => u.hk_status === 'inspect').length
          const head = (
            <>
              <b style={{ display: 'block', fontSize: 14 }}>{floor}</b>
              {(dirty > 0 || check > 0) && <span style={{ display: 'block', color: '#855200', fontSize: 12, fontWeight: 700 }}>{dirty > 0 ? `${dirty} to clean` : `${check} to check`}</span>}
            </>)
          const headStyle = { width: isMobile ? '100%' : 72, flex: 'none', textAlign: 'left', fontFamily: ds.fontDm, color: ds.dark }
          return (
            // a floor with few rooms shares its line with the next one
            <div key={floor} style={{ flex: !isMobile && rooms.length <= 4 ? '0 1 auto' : '1 1 100%', display: 'flex', flexDirection: isMobile ? 'column' : 'row', alignItems: isMobile ? 'stretch' : 'center', gap: 10, padding: '14px 0 10px', borderBottom: '1px solid #EEF0F4' }}>
              {selecting
                ? <button type="button" onClick={() => flip(rooms.filter(unassigned).map((u) => u.id), true)} title="Select the rooms on this floor with no cleaner" style={{ ...headStyle, background: 'none', border: 0, padding: 0, cursor: 'pointer', textDecoration: 'underline' }}>{head}</button>
                : <div style={headStyle}>{head}</div>}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, minWidth: 0 }}>
                {rooms.map((u) => (
                  <Tile key={u.id} u={u} selecting={selecting} selected={picked.has(u.id)}
                    dim={!!((mapBucket && !inBucket(mapBucket, u)) || (onlyWork && u.hk_status === 'clean') || (term && !matches(u)) || (selecting && !assignable(u)))}
                    onClick={() => { if (!selecting) setOpenId(u.id); else if (assignable(u)) flip([u.id], !picked.has(u.id)) }} />))}
              </div>
            </div>)
        })}
      </div>
      <div style={{ color: ds.gray, fontSize: 13, marginTop: 10 }}>{selecting ? 'Tap rooms to select them, or a floor name for its rooms with no cleaner.' : 'Tap any room to open it. To assign several, use Select rooms.'}</div>
    </div>
  )

  const opened = units.find((u) => u.id === openId)
  const count = (k) => units.filter((u) => inBucket(k, u)).length
  const sub = {
    arrivals: `${units.filter((u) => u.arrival_today && u.hk_status !== 'clean').length} not ready`,
    toclean: `${free.length} with no cleaner`, inspect: 'Waiting for you', leaving: 'Check-outs due', stay: 'Guests staying on', ready: 'Nothing to do', oos: 'Not for sale',
  }
  const cards = BUCKETS.filter(([k]) => k !== 'oos' || count('oos') > 0)

  const controls = (
    <>
      <label style={{ position: 'relative', flex: 1, minWidth: 120 }}>
        <Search size={16} aria-hidden="true" style={{ position: 'absolute', left: 12, top: 13, color: ds.gray }} />
        <input aria-label="Find a room or cleaner" placeholder="Find a room or cleaner" value={q} onChange={(e) => setQ(e.target.value)} style={{ ...inp, minHeight: 42, paddingLeft: 36, width: '100%', boxSizing: 'border-box' }} />
      </label>
      <div role="group" aria-label="View" style={{ flex: 'none', display: 'flex', gap: 2, padding: 2, border: `1.5px solid ${ds.border}`, borderRadius: 12, background: '#fff' }}>
        {[['list', 'List', <List key="i" size={16} aria-hidden="true" />], ['map', 'Map', <MapIcon key="i" size={16} aria-hidden="true" />]].map(([k, label, icon]) => (
          <button key={k} type="button" aria-pressed={view === k} onClick={() => show(k)}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minHeight: 34, padding: '0 12px', borderRadius: 9, border: 0, cursor: 'pointer', fontFamily: ds.fontDm, fontWeight: 700, fontSize: 14, background: view === k ? ds.teal : 'transparent', color: view === k ? '#fff' : ds.gray }}>
            {icon}{label}</button>))}
      </div>
    </>
  )

  return (
    <div style={{ display: 'grid', gap: 12 }}>
      {slot ? createPortal(controls, slot) : <div style={{ display: 'flex', gap: 10 }}>{controls}</div>}

      {view === 'list' ? (
        <div style={{ display: 'grid', gridTemplateColumns: isMobile ? 'repeat(2, minmax(0, 1fr))' : 'repeat(auto-fit, minmax(130px, 1fr))', gap: 8 }}>
          {cards.map(([k, label]) => {
            const on = bucket === k && !person && !term
            return (
              <button key={k} type="button" aria-pressed={on} onClick={() => choose(k)}
                style={{ ...card, padding: '10px 12px', textAlign: 'left', cursor: 'pointer', fontFamily: ds.fontDm, color: ds.dark, minWidth: 0, ...(count(k) === 0 ? OFF : {}), ...(on ? { border: `2px solid ${ds.teal}`, background: '#F3F7FF' } : {}) }}>
                <div style={{ fontSize: 24, fontWeight: 800, lineHeight: 1.1 }}>{count(k)}</div>
                <div style={{ fontSize: 13.5, fontWeight: 700 }}>{label}</div>
                <div style={{ fontSize: 12, color: ds.gray }}>{sub[k]}</div>
              </button>)
          })}
        </div>
      ) : (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          {cards.map(([k, label]) => (
            <button key={k} type="button" aria-pressed={mapBucket === k} disabled={count(k) === 0 && mapBucket !== k} onClick={() => setMapBucket(mapBucket === k ? '' : k)}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minHeight: 38, padding: '0 13px', borderRadius: 999, border: `1.5px solid ${mapBucket === k ? ds.teal : ds.border}`, background: mapBucket === k ? ds.mint : '#fff', fontWeight: 700, fontSize: 13.5, cursor: count(k) ? 'pointer' : 'default', fontFamily: ds.fontDm, color: ds.dark, ...(count(k) === 0 ? OFF : {}) }}>
              {count(k) > 0 && <span aria-hidden="true" style={{ width: 13, height: 13, borderRadius: 4, background: SWATCH[k][0], border: `1.5px solid ${SWATCH[k][1]}`, boxSizing: 'border-box' }} />}{label} {count(k)}</button>))}
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, color: ds.gray }}><span aria-hidden="true" style={{ width: 9, height: 9, borderRadius: '50%', background: '#C53030' }} />Arriving, not ready</span>
          <button type="button" aria-pressed={onlyWork} style={{ ...small, marginLeft: 'auto', ...(onlyWork ? { background: ds.mint, borderColor: ds.teal } : {}) }} onClick={() => setOnlyWork((v) => !v)}>Work to do only</button>
          <button type="button" aria-pressed={selecting} style={{ ...btnP, minHeight: 36, padding: '0 14px', fontSize: 13.5 }} onClick={() => (selecting ? stopSelecting() : setSelecting(true))}>{selecting ? 'Done selecting' : 'Select rooms'}</button>
        </div>
      )}

      {view === 'list' && (
        <div role="group" aria-label="Kind of clean" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          {JOB_FILTERS.map(([k, label]) => <button key={k} type="button" aria-pressed={job === k} onClick={() => setJob(k)} style={{ ...pill(job === k), minHeight: 38 }}>{label}</button>)}
          <span style={{ color: ds.gray, fontSize: 13 }}>Stay-over rooms turn dirty by themselves each morning when the hotel has it on.</span>
        </div>)}

      {msg && <div role="status" style={{ color: ds.tealDark, fontSize: 14 }}>{msg}</div>}

      <div style={{ display: 'grid', gridTemplateColumns: isMobile ? 'minmax(0, 1fr)' : panel === 'open' ? 'minmax(0, 1fr) 220px' : 'minmax(0, 1fr) auto', gap: 12, alignItems: 'start' }}>
        <div style={{ minWidth: 0 }}>{view === 'list' ? listView : mapView}{bar}</div>
        {people}
      </div>

      {opened && (
        <div role="dialog" aria-modal="true" aria-label={`Room ${opened.number}`} onClick={() => setOpenId('')} style={{ position: 'fixed', inset: 0, background: 'rgba(15,27,45,.45)', zIndex: ds.z.modal, display: 'flex', justifyContent: 'flex-end' }}>
          <div onClick={(e) => e.stopPropagation()} style={{ width: 'min(440px, 100%)', height: '100%', overflowY: 'auto', background: '#F7F8FA', padding: 16, boxSizing: 'border-box' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <b style={{ fontSize: 18, color: ds.dark }}>Room {opened.number}</b>
              <button type="button" aria-label="Close" style={{ ...btnG, minWidth: 42, padding: 0 }} onClick={() => setOpenId('')}><X size={18} /></button>
            </div>
            {err && <div style={errBox} role="alert">{err}</div>}
            {renderRoom(opened)}
          </div>
        </div>)}
    </div>
  )
}

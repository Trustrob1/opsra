/**
 * frontend/src/modules/hospitality/ReservationSearch.jsx
 * TODAY-DESK-1d — one search box for the Reservations header, available from every tab. Finds a booking by guest name, phone,
 * room number or the booking reference an online guest was sent (first 8 characters of the booking id), and puts the next action
 * (Check in or Open) beside each match. Enter opens the first match. The bookings are read once (90 days back, 9 months ahead) and filtered here.
 */
import { isOverdue, statusText } from './overdue'   // OVERDUE-1
import { useEffect, useMemo, useRef, useState } from 'react'
import { Search } from 'lucide-react'
import { ds } from '../../utils/ds'
import { btnP, btnG } from '../inventory/stockUi'
import { getReservations, hospError, isoToday, addDays, niceDay } from '../../services/hospitality.service'
import { Chip } from './TodayRow'
import { isHours, stayRange } from './shortStayLogic'

const STATUS = { confirmed: ['info', 'Booked'], held: ['warn', 'Held'], checked_in: ['info', 'In house'], checked_out: ['ok', 'Checked out'], cancelled: ['bad', 'Cancelled'], no_show: ['warn', 'No-show'] }
const LIVE = ['confirmed', 'held', 'checked_in']
const refOf = (r) => String(r.id || '').slice(0, 8).toUpperCase()
const MAX = 6

export default function ReservationSearch({ property, canAct, refreshKey, onOpen, filtering = false, value, onType, placeholder = 'Search name, phone, room or ref', style }) {
  const [rows, setRows] = useState(null)
  const [own, setOwn] = useState('')
  const q = value ?? own                                    // TOOLBAR-1: on Bookings the list owns the words and is filtered by them
  const setQ = onType ?? setOwn
  const [openBox, setOpenBox] = useState(false)
  const [err, setErr] = useState('')
  const box = useRef(null)

  useEffect(() => { setRows(null) }, [property.id, refreshKey])          // read again after anything changed
  useEffect(() => {
    if (filtering || !openBox || rows) return
    getReservations(property.id, { start: addDays(isoToday(), -90), end: addDays(isoToday(), 270) })
      .then((x) => { setRows(x); setErr('') }).catch((e) => setErr(hospError(e)))
  }, [openBox, rows, property.id, filtering])
  useEffect(() => {                                                        // click outside closes the list
    const away = (e) => { if (box.current && !box.current.contains(e.target)) setOpenBox(false) }
    document.addEventListener('mousedown', away)
    return () => document.removeEventListener('mousedown', away)
  }, [])

  const needle = q.trim().toLowerCase()
  const found = useMemo(() => {
    if (!rows || needle.length < 2) return []
    const today = isoToday()
    const hit = rows.filter((r) => `${r.guest_name} ${r.guest_phone || ''} ${r.unit_number || ''} ${refOf(r)}`.toLowerCase().includes(needle))
    const dist = (r) => Math.abs(new Date(r.check_in) - new Date(today))
    hit.sort((a, b) => (LIVE.includes(b.status) - LIVE.includes(a.status)) || (dist(a) - dist(b)))
    return hit
  }, [rows, needle])
  const shown = found.slice(0, MAX)

  const pick = (id, mode) => { setOpenBox(false); setQ(''); onOpen(id, mode) }
  const dropdown = openBox && !filtering
  const action = (r) => (canAct && ['confirmed', 'held'].includes(r.status) && r.check_in <= isoToday() ? 'checkin' : '')

  return (
    <div ref={box} style={{ position: 'relative', flex: '1 1 200px', minWidth: 0, fontFamily: ds.fontDm, ...style }}>
      <label style={{ display: 'flex', alignItems: 'center', gap: 10, background: '#fff', border: `1.5px solid ${openBox ? ds.teal : '#C9D1DC'}`, borderRadius: 10, minHeight: 44, padding: '0 14px', boxSizing: 'border-box' }}>
        <Search size={18} color={ds.gray} aria-hidden="true" />
        <span style={{ position: 'absolute', left: -9999 }}>Search bookings</span>
        <input value={q} placeholder={placeholder} autoComplete="off"
          onFocus={() => setOpenBox(true)} onChange={(e) => { setQ(e.target.value); setOpenBox(true) }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') { setOpenBox(false); e.currentTarget.blur() }
            if (e.key === 'Enter' && !filtering && shown[0]) pick(shown[0].id, action(shown[0]))
          }}
          style={{ border: 0, outline: 0, flex: 1, minWidth: 0, fontSize: 15, fontFamily: 'inherit', background: 'transparent', color: ds.dark }} />
      </label>

      {dropdown && needle.length >= 2 && (
        <div style={{ position: 'absolute', top: 'calc(100% + 6px)', left: 0, right: 0, minWidth: 'min(520px, 85vw)', background: '#fff', border: '1px solid #C9D1DC', borderRadius: 14, boxShadow: '0 20px 50px rgba(15,27,45,.18)', padding: 8, zIndex: 40 }}>
          {err ? <div role="alert" style={{ padding: 12, color: '#9B2C2C', fontSize: 14 }}>{err}</div>
            : !rows ? <div style={{ padding: 12, color: ds.gray, fontSize: 14 }}>Searching…</div>
              : shown.length === 0 ? <div style={{ padding: 12, color: ds.gray, fontSize: 14 }}>No booking matches “{q.trim()}”. Check the spelling, or try the phone number or room.</div>
                : <>
                  <div aria-live="polite" style={{ padding: '6px 10px', fontSize: 12, fontWeight: 700, letterSpacing: '.06em', color: ds.gray }}>
                    {found.length} BOOKING{found.length === 1 ? '' : 'S'} FOUND{found.length > MAX ? ` · SHOWING ${MAX}` : ''}
                  </div>
                  {shown.map((r, i) => {
                    const [tone, label] = isOverdue(r) ? ['bad', statusText(r)] : STATUS[r.status] || STATUS.confirmed
                    const act = action(r)
                    return (
                      <div key={r.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: 8, borderRadius: 10, background: i === 0 ? '#F2F5FD' : 'transparent' }}>
                        <button type="button" onClick={() => pick(r.id, '')} aria-label={`Open booking for ${r.guest_name}`}
                          style={{ flex: 1, minWidth: 0, minHeight: 48, textAlign: 'left', background: 'none', border: 0, padding: 0, cursor: 'pointer', fontFamily: 'inherit' }}>
                          <span style={{ display: 'block', fontWeight: 700, fontSize: 15, color: ds.dark }}>{r.guest_name}</span>
                          <span style={{ display: 'block', fontSize: 13, color: ds.gray }}>
                            {r.unit_number ? `Room ${r.unit_number} · ${r.type_name} · ` : ''}{isHours(r) ? stayRange(r) : `${niceDay(r.check_in)} → ${niceDay(r.check_out)}`}{r.guest_phone ? ` · ${r.guest_phone}` : ''}
                          </span>
                        </button>
                        <Chip tone={tone}>{label}</Chip>
                        {act ? <button type="button" style={{ ...btnP, minHeight: 40 }} onClick={() => pick(r.id, 'checkin')}>Check in</button>
                          : <button type="button" style={{ ...btnG, minHeight: 40 }} onClick={() => pick(r.id, '')}>Open</button>}
                      </div>)
                  })}
                  <div style={{ padding: '8px 10px', fontSize: 12.5, color: ds.gray, borderTop: '1px solid #EEF0F4', marginTop: 4 }}>
                    Press Enter to open the first match. Searches the last 90 days and the next 9 months.
                  </div>
                </>}
        </div>)}
    </div>
  )
}

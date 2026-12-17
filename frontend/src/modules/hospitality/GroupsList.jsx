/**
 * frontend/src/modules/hospitality/GroupsList.jsx
 * BOOKING-FLOW-2b / 2g — every group booking in one place. The ones that need someone come first: holds that have ended with unpaid
 * rooms, then holds about to end. Each card shows the same facts in the same places (who, rooms, dates, payment progress, deadline) and
 * offers the one action that fits where the group stands. Tap the card to open it.
 */
import Loading from '../../components/Loading'
import { useEffect, useState } from 'react'
import { ds } from '../../utils/ds'
import { card, btnP, btnG, errBox, nairaShort } from '../inventory/stockUi'
import { listBookingGroups, hospError, niceDay, toNaira } from '../../services/hospitality.service'
import { useIsMobile } from '../../hooks/useIsMobile'
import { Chip } from './TodayRow'
import Ic from './BtnIcon'

const VIEWS = [['open', 'All open'], ['ended', 'Hold ended'], ['holding', 'Guests paying'], ['all', 'Everything']]
const LOOK = { ended: ['bad', 'Hold ended, needs action'], holding: ['info', 'Guests paying'], paid: ['ok', 'Fully paid'], open: ['bad', 'Balance due, no deadline'], closed: ['info', 'Closed'] }
const money = (k) => nairaShort(toNaira(k))
const pill = (on) => ({ minHeight: 40, padding: '0 14px', borderRadius: 999, cursor: 'pointer', fontFamily: ds.fontDm, fontSize: 14, fontWeight: 600, border: `1.5px solid ${on ? ds.teal : ds.border}`, background: on ? ds.mint : '#fff', color: on ? ds.tealDark : ds.dark })

function leftText(h) {
  if (!h || !h.until) return ''
  if (h.expired) return `Ended ${new Date(h.until).toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit' })}`
  const s = h.seconds_left || 0
  return s >= 86400 ? `${Math.floor(s / 86400)} day${s >= 172800 ? 's' : ''} left` : s >= 7200 ? `${Math.floor(s / 3600)}h left` : s >= 60 ? `${Math.floor(s / 60)} min left` : 'ending now'
}
// the deadline turns amber under 6 hours and red once it has ended
const leftColour = (g) => (g.hold && g.hold.expired ? '#9B1C1C' : g.hold && g.hold.seconds_left != null && g.hold.seconds_left < 6 * 3600 ? '#8A5A00' : ds.gray)

function Progress({ paid, total }) {
  const pct = total > 0 ? Math.max(0, Math.min(100, Math.round((paid / total) * 100))) : 0
  return (
    <span role="img" aria-label={`${pct} percent paid`} style={{ display: 'block', height: 8, borderRadius: 999, background: '#E6E9EF', overflow: 'hidden' }}>
      <span style={{ display: 'block', height: '100%', width: `${pct}%`, background: pct >= 100 ? '#1E9E5A' : ds.teal, borderRadius: 999 }} />
    </span>)
}

export default function GroupsList({ property, refreshKey, initialView = 'open', onOpenGroup, canAct = true }) {
  const [view, setView] = useState(initialView)
  const [data, setData] = useState(null)
  const [err, setErr] = useState('')
  const mobile = useIsMobile()
  useEffect(() => { setData(null); listBookingGroups(property.id, view).then((x) => { setData(x); setErr('') }).catch((e) => setErr(hospError(e))) }, [property.id, view, refreshKey])
  const c = data?.counts || {}
  const empty = { open: 'No group bookings are open.', ended: 'No holds have ended. Nothing needs action.', holding: 'No group is waiting for guests to pay.', all: 'No group bookings yet. A booking with two or more rooms becomes a group.' }[view]
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div style={{ color: ds.gray, fontSize: 14.5 }}>A group is a booking with two or more rooms. Open one to take payment, send reminders, release unpaid rooms or change it.</div>
      <div role="group" aria-label="Show groups" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {VIEWS.map(([k, l]) => <button key={k} type="button" aria-pressed={view === k} style={pill(view === k)} onClick={() => setView(k)}>{l}{data ? ` · ${k === 'all' ? c.all : c[k]}` : ''}</button>)}
      </div>
      {err && <div style={errBox} role="alert">{err}</div>}
      {!data && !err && <div style={{ color: ds.gray }}><Loading list /></div>}
      {data && data.groups.length === 0 && <div style={{ ...card, color: ds.gray }}>{empty}</div>}
      {data && data.groups.map((g) => {
        const [tone, label] = LOOK[g.status] || LOOK.open
        const unpaid = g.unpaid_rooms || 0
        const paidRooms = Math.max(0, (g.rooms || 0) - unpaid)
        const left = (g.status === 'holding' || g.status === 'ended') ? leftText(g.hold) : ''
        const action = !canAct ? null : g.status === 'ended' ? ['release', 'Release unpaid rooms', 'release', btnP] : g.status === 'holding' ? ['remind', 'Remind guests', 'remind', btnP] : g.status === 'open' && g.balance_kobo > 0 ? ['pay', 'Take payment', 'pay', btnP] : null
        return (
          <div key={g.id} style={{ ...card, display: 'grid', gap: 12, borderColor: g.status === 'ended' ? '#E5C27A' : undefined, background: g.status === 'ended' ? '#FFFBF2' : '#fff' }}>
            <button type="button" onClick={() => onOpenGroup(g.id)} aria-label={`Open group ${g.name}, ${label}`}
              style={{ all: 'unset', cursor: 'pointer', display: 'grid', gap: 10, boxSizing: 'border-box', width: '100%', fontFamily: ds.fontDm }}>
              <span style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'flex-start' }}>
                <span style={{ minWidth: 0 }}>
                  <strong style={{ display: 'block', color: ds.dark, fontSize: 17 }}>{g.name}</strong>
                  <span style={{ display: 'block', color: ds.gray, fontSize: 14, marginTop: 2 }}>
                    {g.rooms} room{g.rooms === 1 ? '' : 's'}{g.rooms_total > g.rooms ? ` (${g.rooms_total - g.rooms} cancelled)` : ''} · {niceDay(g.check_in)} to {niceDay(g.check_out)} · booked by {g.lead_name || g.name}</span>
                </span>
                <span style={{ display: 'grid', justifyItems: mobile ? 'start' : 'end', gap: 4 }}>
                  <Chip tone={tone}>{label}</Chip>
                  {left && <span style={{ fontSize: 13.5, fontWeight: 700, color: leftColour(g) }}>{left}</span>}
                </span>
              </span>
              <span style={{ display: 'grid', gap: 6 }}>
                <Progress paid={g.paid_kobo} total={g.charges_kobo} />
                <span style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', fontSize: 14.5, color: ds.dark }}>
                  <span><strong>{money(g.paid_kobo)}</strong> of {money(g.charges_kobo)} paid</span>
                  <span style={{ color: ds.gray }}>{g.status === 'paid' ? 'All rooms paid' : `${paidRooms} of ${g.rooms} rooms paid`}{g.balance_kobo > 0 && <b style={{ color: '#9B1C1C' }}> · {money(g.balance_kobo)} left</b>}</span>
                </span>
              </span>
            </button>
            {action && (
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button type="button" style={action[3]} onClick={() => onOpenGroup(g.id, action[0])}><Ic n={action[2]} />{action[1]}</button>
                <button type="button" style={btnG} onClick={() => onOpenGroup(g.id)}><Ic n="open" />Open group</button>
              </div>)}
          </div>)
      })}
    </div>
  )
}

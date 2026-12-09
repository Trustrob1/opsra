/**
 * frontend/src/modules/hospitality/GroupsList.jsx
 * BOOKING-FLOW-2b — every group booking in one place. The ones that need someone come first: holds that have ended with unpaid
 * rooms, then holds about to end. Tap a group to open it, send reminders, release rooms or change it.
 */
import { useEffect, useState } from 'react'
import { ds } from '../../utils/ds'
import { card, errBox, nairaShort } from '../inventory/stockUi'
import { listBookingGroups, hospError, niceDay, toNaira } from '../../services/hospitality.service'
import { useIsMobile } from '../../hooks/useIsMobile'
import { Chip } from './TodayRow'

const VIEWS = [['open', 'All open'], ['ended', 'Hold ended'], ['holding', 'Holding'], ['all', 'Everything']]
const LOOK = { ended: ['warn', 'Hold ended, needs action'], holding: ['info', 'Holding for payment'], paid: ['ok', 'Fully paid'], open: ['bad', 'Money to collect'], closed: ['info', 'Closed'] }
const money = (k) => nairaShort(toNaira(k))
const pill = (on) => ({ minHeight: 40, padding: '0 14px', borderRadius: 999, cursor: 'pointer', fontFamily: ds.fontDm, fontSize: 14, fontWeight: 600, border: `1.5px solid ${on ? ds.teal : ds.border}`, background: on ? ds.mint : '#fff', color: on ? ds.tealDark : ds.dark })

function leftText(h) {
  if (!h || !h.until) return ''
  if (h.expired) return `Ended ${new Date(h.until).toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit' })}`
  const s = h.seconds_left || 0
  return s >= 86400 ? `${Math.floor(s / 86400)} day${s >= 172800 ? 's' : ''} left` : s >= 7200 ? `${Math.floor(s / 3600)}h left` : s >= 60 ? `${Math.floor(s / 60)} min left` : 'ending now'
}

export default function GroupsList({ property, refreshKey, initialView = 'open', onOpenGroup }) {
  const [view, setView] = useState(initialView)
  const [data, setData] = useState(null)
  const [err, setErr] = useState('')
  const mobile = useIsMobile()
  useEffect(() => { setData(null); listBookingGroups(property.id, view).then((x) => { setData(x); setErr('') }).catch((e) => setErr(hospError(e))) }, [property.id, view, refreshKey])
  const c = data?.counts || {}
  const empty = { open: 'No group bookings are open.', ended: 'No holds have ended. Nothing needs action.', holding: 'No group is waiting for guests to pay.', all: 'No group bookings yet. A booking with two or more rooms becomes a group.' }[view]
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div style={{ color: ds.gray, fontSize: 14.5 }}>A group is a booking with two or more rooms. Tap one to take payment, send reminders, release unpaid rooms or change it.</div>
      <div role="group" aria-label="Show groups" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {VIEWS.map(([k, l]) => <button key={k} type="button" aria-pressed={view === k} style={pill(view === k)} onClick={() => setView(k)}>{l}{data ? ` · ${k === 'all' ? c.all : c[k]}` : ''}</button>)}
      </div>
      {err && <div style={errBox} role="alert">{err}</div>}
      {!data && !err && <div style={{ color: ds.gray }}>Loading…</div>}
      {data && data.groups.length === 0 && <div style={{ ...card, color: ds.gray }}>{empty}</div>}
      {data && data.groups.map((g) => {
        const [tone, label] = LOOK[g.status] || LOOK.open
        return (
          <button key={g.id} type="button" onClick={() => onOpenGroup(g.id)} aria-label={`Open group ${g.name}, ${label}`}
            style={{ ...card, textAlign: 'left', cursor: 'pointer', font: 'inherit', display: 'grid', gap: 6, width: '100%', borderColor: g.status === 'ended' ? '#E5C27A' : undefined, background: g.status === 'ended' ? '#FFFBF2' : '#fff' }}>
            <span style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
              <strong style={{ color: ds.dark, fontSize: 16 }}>{g.name}</strong><Chip tone={tone}>{label}</Chip></span>
            <span style={{ color: ds.gray, fontSize: 14 }}>
              {g.rooms} room{g.rooms === 1 ? '' : 's'}{g.rooms_total > g.rooms ? ` (${g.rooms_total - g.rooms} cancelled)` : ''} · {niceDay(g.check_in)} to {niceDay(g.check_out)}{g.lead_name && g.lead_name !== g.name ? ` · booked by ${g.lead_name}` : ''}</span>
            <span style={{ display: 'flex', gap: mobile ? 10 : 18, flexWrap: 'wrap', color: ds.dark, fontSize: 14.5 }}>
              <span>Total {money(g.charges_kobo)}</span><span>Paid {money(g.paid_kobo)}</span>
              {g.balance_kobo > 0 && <strong>Still to pay {money(g.balance_kobo)}</strong>}
              {(g.status === 'holding' || g.status === 'ended') && <span style={{ color: g.status === 'ended' ? '#8A5A00' : ds.gray }}>{g.unpaid_rooms} room{g.unpaid_rooms === 1 ? '' : 's'} unpaid · {leftText(g.hold)}</span>}
            </span>
          </button>)
      })}
    </div>
  )
}

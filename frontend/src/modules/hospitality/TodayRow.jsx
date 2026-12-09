/**
 * frontend/src/modules/hospitality/TodayRow.jsx
 * TODAY-DESK-1 — one arrival or departure on the front desk's Today list: who, room, dates, what is owed, and the one button
 * that does the next job (Check in, Take payment, Check out). Tapping the name opens the full booking.
 */
import { useEffect, useState } from 'react'
import { ds } from '../../utils/ds'
import { btnP, btnG, nairaShort } from '../inventory/stockUi'
import { checkOutGuest, hospError, niceDay, toNaira } from '../../services/hospitality.service'
import Ic from './BtnIcon'
import { MinibarAsk } from './MinibarCheck'

const TONE = { ok: ['#136B3A', '#DDF3E6'], warn: ['#8A5A00', '#FFF1D6'], bad: ['#9B1C1C', '#FBE4E4'], info: ['#1B43B8', '#E8EEFD'] }
const initials = (n) => String(n || '?').split(' ').filter(Boolean).map((w) => w[0]).slice(0, 2).join('').toUpperCase()

export function Chip({ tone = 'info', children }) {
  const [fg, bg] = TONE[tone]
  return <span style={{ display: 'inline-block', fontSize: 12, fontWeight: 700, padding: '3px 10px', borderRadius: 999, background: bg, color: fg, whiteSpace: 'nowrap' }}>{children}</span>
}

/** BOOKING-FLOW-2b — the "Group" chip opens the whole group (who has paid, reminders, release). It sits inside a tap-to-open row, so it stops that tap. */
export function GroupChip({ id, onOpenGroup }) {
  const go = (e) => { e.stopPropagation(); onOpenGroup(id) }
  return <span role="button" tabIndex={0} aria-label="Open the whole group booking" onClick={go} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(e) } }}
    style={{ display: 'inline-block', fontSize: 12, fontWeight: 700, padding: '3px 10px', borderRadius: 999, background: '#E8EEFD', color: '#1B43B8', whiteSpace: 'nowrap', cursor: 'pointer', textDecoration: 'underline' }}>Group · open</span>
}

// TODAY-DESK-1b: why the room can't take the guest yet, in words the front desk can act on (the server still decides at check-in)
const NOT_READY = {
  cleaning: (m) => (m ? 'Room not ready. You can check in with a reason.' : 'Room not ready. Ask housekeeping or a manager.'),
  occupied: () => 'The earlier guest has not checked out yet.',
  out_of_service: () => 'Room is out of service. Move the guest to another room.',
}
const ROOM = { ready: ['ok', 'Room ready'], cleaning: ['warn', 'Being cleaned'], occupied: ['warn', 'Earlier guest still in'], out_of_service: ['bad', 'Out of service'] }

// Whole minutes left on an online booking's room hold (0 or less = about to be released).
const minutesLeft = (iso) => (iso ? Math.ceil((new Date(iso).getTime() - Date.now()) / 60000) : null)

export default function TodayRow({ r, kind, today, canAct, canManage, onOpen, onOpenGroup, onChanged }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [, tick] = useState(0)
  const held = kind === 'arrival' && r.status === 'held'
  useEffect(() => {                       // keep "12 min left" honest while the page stays open
    if (!held) return undefined
    const t = setInterval(() => tick((n) => n + 1), 30000)
    return () => clearInterval(t)
  }, [held])

  const online = r.source === 'online'
  const guests = (Number(r.adults) || 0) + (Number(r.children) || 0)
  const owed = r.balance_kobo
  const late = kind === 'arrival' ? r.check_in < today : r.check_out < today
  const left = held ? minutesLeft(r.hold_expires_at) : null
  const room = kind === 'arrival' ? ROOM[r.room_state] : null
  const notReady = kind === 'arrival' && !held && NOT_READY[r.room_state] ? NOT_READY[r.room_state](canManage) : ''

  const checkOut = async () => {
    setBusy(true); setErr('')
    try { await checkOutGuest(r.id); onChanged() } catch (e) { setErr(hospError(e)) } finally { setBusy(false) }
  }

  let action = null
  if (canAct) {
    if (kind === 'arrival') {
      action = held
        ? <button type="button" disabled style={{ ...btnP, background: '#E5E8EE', color: ds.gray, cursor: 'not-allowed', minWidth: 130, minHeight: 44 }}><Ic n="checkin" />Check in</button>
        : <button type="button" style={{ ...btnP, minWidth: 130, minHeight: 44 }} onClick={() => onOpen(r.id, 'checkin')}><Ic n="checkin" />Check in</button>
    } else if (owed === null || owed === undefined) {
      action = <button type="button" style={{ ...btnP, minWidth: 130, minHeight: 44 }} onClick={() => onOpen(r.id)}><Ic n="open" />Open</button>
    } else if (owed > 0) {
      action = <button type="button" style={{ ...btnP, minWidth: 130, minHeight: 44 }} onClick={() => onOpen(r.id)}><Ic n="pay" />Take payment</button>
    } else {
      action = <button type="button" style={{ ...btnP, minWidth: 130, minHeight: 44, opacity: busy ? 0.55 : 1 }} disabled={busy} onClick={checkOut}><Ic n="checkout" />{busy ? 'Checking out…' : 'Check out'}</button>
    }
  }

  return (
    <div style={{ background: '#fff', border: `1px solid ${ds.border}`, borderRadius: 12, padding: '12px 16px', marginBottom: 8, fontFamily: ds.fontDm }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
        <button type="button" onClick={() => onOpen(r.id)} aria-label={`Open booking for ${r.guest_name}`}
          style={{ display: 'flex', alignItems: 'center', gap: 12, flex: '1 1 260px', minWidth: 0, minHeight: 48, textAlign: 'left', background: 'none', border: 0, padding: 0, cursor: 'pointer', fontFamily: ds.fontDm }}>
          <span aria-hidden="true" style={{ width: 40, height: 40, borderRadius: '50%', background: '#E8EEFD', color: '#1B43B8', fontWeight: 700, fontSize: 14, display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}>{initials(r.guest_name)}</span>
          <span style={{ minWidth: 0 }}>
            <span style={{ display: 'block', color: ds.dark, fontWeight: 700, fontSize: 16 }}>{r.guest_name}</span>
            <span style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', color: ds.gray, fontSize: 13.5 }}>
              {online && <Chip tone="info">Website</Chip>}
              {r.group_id && (onOpenGroup ? <GroupChip id={r.group_id} onOpenGroup={onOpenGroup} /> : <Chip tone="info">Group</Chip>)}
              {r.arrive_by && r.status === 'confirmed' && !late && <Chip tone="info">Arrives by {new Date(r.arrive_by).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</Chip>}
              {late && <Chip tone="warn">{kind === 'arrival' ? `Late: was due ${niceDay(r.check_in)}` : `Overdue: was due ${niceDay(r.check_out)}`}</Chip>}
              <span>{r.nights} night{Number(r.nights) === 1 ? '' : 's'}{guests ? ` · ${guests} guest${guests === 1 ? '' : 's'}` : ''}</span>
            </span>
          </span>
        </button>

        <div style={{ flex: '1 1 170px', minWidth: 150 }}>
          <div style={{ color: ds.dark, fontWeight: 600, fontSize: 15 }}>Room {r.unit_number} · {r.type_name}</div>
          {room && <Chip tone={room[0]}>{room[1]}</Chip>}
        </div>

        <div style={{ flex: '0 1 150px', color: '#3B4254', fontSize: 14 }}>{niceDay(r.check_in)} → {niceDay(r.check_out)}</div>

        <div style={{ flex: '0 1 140px', minWidth: 110 }}>
          {held ? <><Chip tone="warn">Paying now</Chip><div style={{ fontSize: 12, color: ds.gray, marginTop: 2 }}>{left !== null && left > 0 ? `Room held ${left} min` : 'Hold ending'}</div></>
            : owed === null || owed === undefined ? null
              : owed > 0 ? <><Chip tone="bad">{nairaShort(toNaira(owed))} due</Chip>{online && r.net_paid_kobo > 0 && <div style={{ fontSize: 12, color: ds.gray, marginTop: 2 }}>Deposit paid online</div>}</>
                : <Chip tone="ok">Paid</Chip>}
        </div>

        {action}
      </div>
      {kind !== 'arrival' && canAct && r.minibar && <div style={{ marginTop: 8 }}><MinibarAsk reservationId={r.id} initial={r.minibar} onAnswered={onChanged} /></div>}
      {notReady && <div style={{ marginTop: 8, background: '#FFF1D6', color: '#8A5A00', borderRadius: 8, padding: '6px 10px', fontSize: 13.5 }}>{notReady}</div>}
      {err && <div role="alert" style={{ marginTop: 8, color: '#9B2C2C', fontSize: 13.5 }}>{err}</div>}
    </div>
  )
}

// TODAY-DESK-1f: a guest in a room tonight (not leaving today): who, room, when they leave, what they owe, and a way to add a charge or take payment
export function StayingRow({ r, canAct, onOpen }) {
  const owed = r.balance_kobo
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap', padding: '10px 16px', borderBottom: `1px solid ${ds.border}`, fontFamily: ds.fontDm }}>
      <button type="button" onClick={() => onOpen(r.id)} aria-label={`Open booking for ${r.guest_name}`}
        style={{ flex: '1 1 200px', minWidth: 0, minHeight: 44, textAlign: 'left', background: 'none', border: 0, padding: 0, cursor: 'pointer', fontFamily: ds.fontDm, color: ds.dark, fontWeight: 700, fontSize: 15 }}>{r.guest_name}</button>
      <span style={{ flex: '1 1 170px', fontSize: 14.5, color: ds.dark }}>Room {r.unit_number} · {r.type_name}</span>
      <span style={{ flex: '0 1 150px', fontSize: 14, color: '#3B4254' }}>Leaves {niceDay(r.check_out)}</span>
      <span style={{ flex: '0 1 120px', minWidth: 100 }}>
        {owed === null || owed === undefined ? null : owed > 0 ? <Chip tone="bad">{nairaShort(toNaira(owed))} due</Chip> : <Chip tone="ok">Paid</Chip>}
      </span>
      {canAct && <button type="button" style={{ ...btnG, minHeight: 40, minWidth: 120 }} onClick={() => onOpen(r.id)}><Ic n={owed > 0 ? 'pay' : 'add'} />{owed > 0 ? 'Take payment' : 'Add charge'}</button>}
    </div>
  )
}

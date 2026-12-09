/**
 * frontend/src/modules/hospitality/GroupManage.jsx
 * BOOKING-FLOW-2b — things done to a whole group booking: change the dates of every room, add a room, cancel the group.
 * The server moves all the rooms or none, and always needs a reason to cancel.
 */
import { useEffect, useState } from 'react'
import { Plus, CalendarDays, XCircle } from 'lucide-react'
import { ds } from '../../utils/ds'
import { card, lab, inp, btnP, btnG, disabled, nairaShort } from '../inventory/stockUi'
import { changeGroupDates, addGroupRoom, cancelBookingGroup, getAvailability, hospError, toNaira, niceDay } from '../../services/hospitality.service'
import { ReasonBox } from './GroupSend'
import { contactProblem } from './payLinks'
import Ic from './BtnIcon'

const LIVE = ['confirmed', 'held', 'checked_in']
const money = (k) => nairaShort(toNaira(k))
const chip = (on) => ({ display: 'inline-flex', alignItems: 'center', gap: 6, minHeight: 38, padding: '0 14px', borderRadius: 999, cursor: 'pointer', fontFamily: ds.fontDm, fontSize: 14, fontWeight: 600,
  border: `1.5px solid ${on ? ds.teal : ds.border}`, background: on ? ds.mint : '#fff', color: on ? ds.tealDark : ds.dark })

export default function GroupManage({ g, groupId, propertyId, onDone, onError }) {
  const live = g.reservations.filter((r) => LIVE.includes(r.status))
  const first = live[0]
  const [mode, setMode] = useState('')
  const [busy, setBusy] = useState(false)
  const [dates, setDates] = useState({ ci: first?.check_in || '', co: first?.check_out || '' })
  const [av, setAv] = useState(null)
  const [room, setRoom] = useState({ typeId: '', unitId: '', name: '', contact: '' })
  const arrived = live.some((r) => r.status === 'checked_in')
  const paidRooms = g.reservations.filter((r) => ['confirmed', 'held'].includes(r.status) && (r.folio?.net_paid_kobo || 0) > 0)

  useEffect(() => {
    if (mode !== 'room' || !first) return
    setAv(null)
    getAvailability(propertyId, first.check_in, first.check_out).then(setAv).catch((e) => onError(hospError(e)))
  }, [mode]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!live.length) return null
  const run = async (fn, done) => {
    setBusy(true); onError('')
    try { await fn(); setMode(''); onDone(done) } catch (e) { onError(hospError(e)) } finally { setBusy(false) }
  }
  const datesWhy = !dates.ci || !dates.co ? 'Choose both dates.' : dates.co <= dates.ci ? 'Check-out must be after check-in.' : ''
  const type = av?.types.find((t) => t.unit_type_id === room.typeId)
  const taken = new Set(live.map((r) => r.unit_id))
  const roomWhy = !room.typeId ? 'Choose a room type.' : !room.unitId ? 'Choose the room number.' : contactProblem(room.contact)

  if (!mode) {
    return (
      <div style={{ ...card, display: 'grid', gap: 10 }}>
        <strong style={{ color: ds.dark }}>Change this group booking</strong>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" style={{ ...btnG, display: 'inline-flex', alignItems: 'center', gap: 6 }} onClick={() => { setDates({ ci: first.check_in, co: first.check_out }); setMode('dates') }}><CalendarDays size={16} aria-hidden="true" />Change the dates</button>
          <button type="button" style={{ ...btnG, display: 'inline-flex', alignItems: 'center', gap: 6 }} onClick={() => { setRoom({ typeId: '', unitId: '', name: '', contact: '' }); setMode('room') }}><Plus size={16} aria-hidden="true" />Add a room</button>
          <button type="button" style={{ ...btnG, display: 'inline-flex', alignItems: 'center', gap: 6, color: '#9B1C1C' }} onClick={() => setMode('cancel')}><XCircle size={16} aria-hidden="true" />Cancel the whole group</button>
        </div>
      </div>)
  }

  if (mode === 'dates') {
    return (
      <div style={{ ...card, display: 'grid', gap: 10 }}>
        <strong style={{ color: ds.dark }}>Change the dates of every room</strong>
        {arrived ? <div role="status" style={{ color: ds.gray, fontSize: 14 }}>A guest in this group has already arrived. Change that room’s dates from its own booking.</div> : (
          <>
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
              <div><label style={lab} htmlFor="gm-ci">Check-in</label><input id="gm-ci" type="date" style={inp} value={dates.ci} onChange={(e) => setDates((x) => ({ ...x, ci: e.target.value }))} /></div>
              <div><label style={lab} htmlFor="gm-co">Check-out</label><input id="gm-co" type="date" style={inp} value={dates.co} onChange={(e) => setDates((x) => ({ ...x, co: e.target.value }))} /></div>
            </div>
            <div style={{ color: ds.gray, fontSize: 14 }}>All {live.length} rooms move together. If one room is not free on the new dates, nothing changes and you are told which room.</div>
          </>)}
        <div style={{ display: 'flex', gap: 8 }}>
          {!arrived && <button type="button" style={disabled(btnP, busy || !!datesWhy)} disabled={busy || !!datesWhy} onClick={() => run(() => changeGroupDates(groupId, dates.ci, dates.co), `All rooms moved to ${niceDay(dates.ci)} to ${niceDay(dates.co)}.`)}><Ic n="dates" />Move all rooms</button>}
          <button type="button" style={btnG} onClick={() => setMode('')}><Ic n="back" />Back</button>
        </div>
        {!arrived && datesWhy && <div role="status" style={{ color: ds.gray, fontSize: 13.5 }}>{datesWhy}</div>}
      </div>)
  }

  if (mode === 'room') {
    return (
      <div style={{ ...card, display: 'grid', gap: 12 }}>
        <strong style={{ color: ds.dark }}>Add a room for {niceDay(first.check_in)} to {niceDay(first.check_out)}</strong>
        {!av ? <div style={{ color: ds.gray }}>Looking for free rooms…</div> : (
          <>
            <div><span style={lab}>Room type</span>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>{av.types.map((t) => {
                const left = t.units.filter((u) => !taken.has(u.id)).length
                return <button key={t.unit_type_id} type="button" aria-pressed={room.typeId === t.unit_type_id} disabled={left === 0} style={{ ...chip(room.typeId === t.unit_type_id), opacity: left ? 1 : 0.45 }}
                  onClick={() => setRoom((x) => ({ ...x, typeId: t.unit_type_id, unitId: '' }))}>{t.name} · {left ? `${money(t.avg_rate_kobo)} · ${left} free` : 'none free'}</button>
              })}</div></div>
            {type && <div><span style={lab}>Room number</span>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>{type.units.filter((u) => !taken.has(u.id)).map((u) => (
                <button key={u.id} type="button" aria-pressed={room.unitId === u.id} style={chip(room.unitId === u.id)} onClick={() => setRoom((x) => ({ ...x, unitId: u.id }))}>{u.number}</button>))}</div></div>}
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
              <div style={{ flex: '1 1 160px' }}><label style={lab} htmlFor="gm-n">Guest name (optional)</label><input id="gm-n" style={inp} maxLength={120} value={room.name} placeholder="Same as the person booking" onChange={(e) => setRoom((x) => ({ ...x, name: e.target.value }))} /></div>
              <div style={{ flex: '1 1 160px' }}><label style={lab} htmlFor="gm-c">Phone or email (optional)</label><input id="gm-c" style={inp} maxLength={200} value={room.contact} onChange={(e) => setRoom((x) => ({ ...x, contact: e.target.value }))} />
                {contactProblem(room.contact) && <div role="alert" style={{ color: '#B42318', fontSize: 13, marginTop: 4 }}>{contactProblem(room.contact)}</div>}</div>
            </div>
          </>)}
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" style={disabled(btnP, busy || !!roomWhy)} disabled={busy || !!roomWhy}
            onClick={() => run(() => addGroupRoom(groupId, { unit_type_id: room.typeId, unit_id: room.unitId, guest_name: room.name.trim() || null, guest_contact: room.contact.trim() || null }), 'Room added to the group.')}><Ic n="add" />Add this room</button>
          <button type="button" style={btnG} onClick={() => setMode('')}><Ic n="back" />Back</button>
        </div>
        {av && roomWhy && !contactProblem(room.contact) && <div role="status" style={{ color: ds.gray, fontSize: 13.5 }}>{roomWhy}</div>}
      </div>)
  }

  return (
    <ReasonBox title="Cancel the whole group booking?" busy={busy}
      text={<div style={{ color: ds.dark, fontSize: 14.5 }}>
        <div>This cancels {live.filter((r) => r.status !== 'checked_in').length} room{live.filter((r) => r.status !== 'checked_in').length === 1 ? '' : 's'}{arrived ? '. Guests already in the house are not cancelled' : ''}.</div>
        {paidRooms.length > 0 && <div style={{ marginTop: 6, color: '#7A5300' }}><strong>Money was paid for room{paidRooms.length === 1 ? '' : 's'} {paidRooms.map((r) => r.unit_number).join(', ')}.</strong> Cancelling does not refund it. Deal with the refund from that booking.</div>}
      </div>}
      keepLabel="No, keep the booking" presets={['Guests cancelled', 'Event called off', 'Booked by mistake']} confirm="Yes, cancel the group"
      onConfirm={(reason) => run(() => cancelBookingGroup(groupId, reason), 'The group booking is cancelled.')} onCancel={() => setMode('')} />)
}

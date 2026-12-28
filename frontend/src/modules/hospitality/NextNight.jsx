/**
 * frontend/src/modules/hospitality/NextNight.jsx
 * JOIN-STAY-1: the guest is in the room and has another night booked. One button moves that night to follow this stay,
 * so they do not check out and check in again. Screens 67–74.
 */
import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { AlertCircle, CheckCircle2 } from 'lucide-react'
import { ds } from '../../utils/ds'
import { card, btnP, btnG, errBox, disabled, nairaShort } from '../inventory/stockUi'
import { addDays, addNextNight, askNextNight, getNextNight, hospError, niceDay, toNaira, undoNextNight } from '../../services/hospitality.service'
import { Dialog } from './BookingScreenParts'
import StatementSend from './StatementSend'
import Ic from './BtnIcon'

const Other = lazy(() => import('./ReservationDetail'))   // lazy: ReservationDetail imports this file

const money = (k) => nairaShort(toNaira(k))
const day = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
const room_ = (n) => (/^room/i.test(String(n)) ? String(n) : `Room ${n}`)   // some rooms are saved as "Room 4"
const noon = (t) => (!t || t.startsWith('12:00') ? '12 noon' : t.slice(0, 5))
const LOOK = {
  have: ['#EAF1FD', '#173E8C', '1px solid #B8CCF5'], add: ['#E5F4EA', '#1B5E36', '2px solid #1B7A43'], off: ['#F6F7FA', '#667085', '1px dashed #C5CBD6'],
  out: ['#fff', '#5B6270', '1px solid #E1E5EC'], bad: ['#FDE7E7', '#9B1C1C', '2px solid #9B1C1C'],
}
const BANNER = { green: ['#E5F4EA', '#1B5E36', CheckCircle2], amber: ['#FFF1D6', '#6E4200', AlertCircle] }

const span = (from, to) => (addDays(from, 1) === to ? day(from) : `${day(from)} – ${day(addDays(to, -1))}`)

function Tiles({ items }) {
  return (
    <div style={{ display: 'flex', gap: 6 }}>
      {items.map(([d, s, k]) => (
        <div key={d + s} style={{ flex: 1, minWidth: 0, background: LOOK[k][0], color: LOOK[k][1], border: LOOK[k][2], borderRadius: 12, padding: '10px 6px', textAlign: 'center' }}>
          <strong style={{ display: 'block', fontSize: 15.5, textDecoration: k === 'off' ? 'line-through' : 'none' }}>{d}</strong>
          <span style={{ fontSize: 12 }}>{s}</span>
        </div>))}
    </div>)
}

function Banner({ tone, title, children }) {
  const [bg, fg, Icon] = BANNER[tone]
  return (
    <div style={{ display: 'flex', gap: 10, background: bg, color: fg, borderRadius: 12, padding: '12px 14px', fontSize: 14, lineHeight: 1.45 }}>
      <Icon size={20} aria-hidden="true" style={{ flex: 'none' }} />
      <div style={{ minWidth: 0 }}><strong style={{ fontSize: 15 }}>{title}</strong><div>{children}</div></div>
    </div>)
}

function Line({ label, value, strong }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '9px 0', borderTop: '1px solid #E1E5EC', fontSize: 15 }}>
      <span style={{ color: ds.gray }}>{label}</span><span style={{ textAlign: 'right', fontWeight: strong ? 700 : 400 }}>{value}</span>
    </div>)
}

export default function NextNight({ r, canManage, phone, onChanged }) {
  const [data, setData] = useState(null)
  const [open, setOpen] = useState(false)
  const [other, setOther] = useState(null)
  const [pick, setPick] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [note, setNote] = useState('')

  const read = useCallback(() => {
    if (r?.status !== 'checked_in') { setData(null); return }
    getNextNight(r.id).then(setData).catch(() => setData(null))   // the booking screen works without this card
  }, [r])
  useEffect(() => { read() }, [read])

  const o = data?.offer
  const undo = data?.undo
  if (!o && !undo) return null

  const big = { minHeight: phone ? 52 : 44, ...(phone ? { width: '100%' } : null), justifyContent: 'center' }
  const run = (fn, after) => {
    setBusy(true); setErr(''); setNote('')
    fn().then(after).catch((e) => setErr(hospError(e))).finally(() => setBusy(false))
  }
  const show = () => { setErr(''); setNote(''); setPick(''); setOpen(true) }
  const room = o && (o.room_free ? o.present : o.rooms.find((x) => x.unit_id === pick))
  const extra = room?.extra_kobo || 0
  const save = (price) => run(() => addNextNight(r.id, { booking_id: o.booking_id, unit_id: room.unit_id, price }), () => { setOpen(false); onChanged() })
  const ask = () => run(() => askNextNight(r.id), () => setNote('The manager has been told. Nothing changes until they do it.'))
  const action = o && (o.moves ? `Move ${day(o.booked_from)} to ${o.add_from === r.check_out ? day(o.add_from) : 'follow this stay'}` : 'Make it one stay')

  let body = null
  if (o && open) {
    const gap = o.booked_from > o.add_from
    const now = [[span(o.stay_from, o.add_from), 'Staying', 'have'], ...(gap ? [[span(o.add_from, o.booked_from), 'Not booked', 'off']] : []), [span(o.booked_from, o.booked_to), 'Booked', 'have']]
    const after = [[span(o.stay_from, o.add_from), 'Staying', 'have'], [span(o.add_from, o.add_to), !o.room_free ? (room ? room_(room.number) : `${room_(o.room)} taken`) : o.moves ? 'Moved here' : 'Added', !o.room_free && !room ? 'bad' : 'add'], [day(o.add_to), `Out by ${noon(o.out_time)}`, 'out']]
    const nights = o.stay_nights + o.nights
    body = (
      <Dialog title="Add that night to this stay" subtitle={`${r.guest_name} · ${room_(o.room)}`} phone={phone} width={640} onClose={() => setOpen(false)}>
        <div style={{ display: 'grid', gap: 14 }}>
          <div><div style={{ fontSize: 13, color: ds.gray, marginBottom: 6 }}>Now: two bookings</div><Tiles items={now} /></div>
          <div><div style={{ fontSize: 13, color: ds.gray, marginBottom: 6 }}>After: one stay</div><Tiles items={after} /></div>
          {o.blocked && <Banner tone="amber" title="The other booking has something waiting on it">It can’t be added yet: {o.blocked}. Open that booking and settle it first.</Banner>}
          {!o.blocked && !o.room_free && (
            <div>
              <div style={{ fontSize: 14, color: ds.gray, marginBottom: 6 }}>{o.rooms.length ? `${room_(o.room)} is taken. Choose a room for the added night. ${r.guest_name} moves today.` : 'No room is free for that night.'}</div>
              {o.rooms.map((x) => (
                <div key={x.unit_id} style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '8px 0', borderTop: '1px solid #E1E5EC' }}>
                  <div style={{ flex: 1, minWidth: 0 }}><strong>{room_(x.number)}</strong><div style={{ fontSize: 13, color: ds.gray }}>{x.type_name} · {x.ready ? 'clean' : 'not cleaned yet'} · {x.extra_kobo === 0 ? 'same price' : `${money(Math.abs(x.extra_kobo))} ${x.extra_kobo > 0 ? 'more' : 'less'}`}</div></div>
                  <button type="button" aria-pressed={pick === x.unit_id} style={{ ...(pick === x.unit_id ? btnP : btnG), minHeight: 44 }} onClick={() => setPick(x.unit_id)}><Ic n={pick === x.unit_id ? 'ok' : 'open'} />{pick === x.unit_id ? 'Chosen' : 'Use this room'}</button>
                </div>))}
            </div>)}
          {!o.blocked && room && (
            <>
              <div>
                <Line label="Check-out" value={`${niceDay(o.add_to)}, by ${noon(o.out_time)}`} strong />
                <Line label={`${nights} night${nights === 1 ? '' : 's'}`} value={money(o.charges_kobo + extra)} />
                {extra !== 0 && <Line label={`Added night${o.nights > 1 ? 's' : ''}, already paid for`} value={money(o.old_kobo)} />}
                {extra !== 0 && <Line label={`Price now for ${niceDay(o.add_from)}`} value={money(room.new_kobo)} />}
                <Line label="Already paid, both bookings" value={money(o.stay_paid_kobo + o.paid_kobo)} />
                <Line label="Balance" value={money(o.balance_kobo + extra)} strong />
                {o.caution_kobo > 0 && <Line label="Caution deposit held, both bookings (refundable)" value={money(o.caution_kobo)} />}
              </div>
              {extra === 0
                ? <Banner tone="green" title={`${room_(room.number)} is free and the price is the same`}>Nothing to collect or refund.</Banner>
                : <Banner tone="amber" title="A manager has to approve a price change">{canManage ? 'Choose the new price, or keep the price already paid.' : 'Ask a manager. It goes to them to confirm.'}</Banner>}
            </>)}
          {err && <div style={{ ...errBox, marginBottom: 0 }}>{err}</div>}
          {note && <Banner tone="green" title="Sent">{note}</Banner>}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {!o.blocked && room && extra === 0 && <button type="button" disabled={busy} style={{ ...btnP, ...big, ...(busy ? disabled : null) }} onClick={() => save(null)}><Ic n="ok" />{action}</button>}
            {!o.blocked && room && extra !== 0 && canManage && <button type="button" disabled={busy} style={{ ...btnP, ...big, ...(busy ? disabled : null) }} onClick={() => save('new')}><Ic n="ok" />Use the new price</button>}
            {!o.blocked && room && extra !== 0 && canManage && <button type="button" disabled={busy} style={{ ...btnG, ...big }} onClick={() => save('old')}><Ic n="pay" />Keep the old price</button>}
            {!o.blocked && room && extra !== 0 && !canManage && <button type="button" disabled={busy || !!note} style={{ ...btnP, ...big, ...(busy || note ? disabled : null) }} onClick={ask}><Ic n="remind" />Ask a manager</button>}
            <button type="button" style={{ ...btnG, ...big }} onClick={() => setOpen(false)}><Ic n="back" />Back</button>
          </div>
        </div>
      </Dialog>)
  }

  return (
    <>
      {o && (
        <section style={{ ...card, border: `2px solid ${ds.teal}`, padding: 16 }}>
          <strong style={{ display: 'block', fontSize: 17 }}>{r.guest_name} has another night booked</strong>
          <div style={{ fontSize: 14, color: ds.gray, margin: '4px 0 10px' }}>
            {niceDay(o.booked_from)}{o.nights > 1 ? `, ${o.nights} nights` : ''} · paid {money(o.paid_kobo)}. {o.moves ? 'If they want it straight after this stay, move it here.' : 'It follows this stay.'} They do not check out and check in again.
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <button type="button" style={{ ...btnP, ...big }} onClick={show}><Ic n="add" />Add that night to this stay</button>
            <button type="button" style={{ ...btnG, ...big }} onClick={() => setOther(o.booking_id)}><Ic n="open" />Open that booking</button>
          </div>
        </section>)}
      {undo && (
        <section style={{ display: 'grid', gap: 10 }}>
          <Banner tone="green" title={`${r.guest_name} now stays until ${niceDay(r.check_out)}.`}>
            The night booked for {niceDay(undo.booked_from)} is now part of this stay, on one bill. That booking is joined, not cancelled.
          </Banner>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <StatementSend reservationId={r.id} label="Send updated receipt" onSent={onChanged} />
            {canManage && <button type="button" disabled={busy} style={{ ...btnG, ...big }} onClick={() => { if (window.confirm('Undo this? The night and its payment go back to the other booking.')) run(() => undoNextNight(r.id), onChanged) }}><Ic n="refund" />Undo (manager)</button>}
          </div>
          {err && <div style={{ ...errBox, marginBottom: 0 }}>{err}</div>}
        </section>)}
      {body}
      {other && <Suspense fallback={null}><Other id={other} canAct canManage={canManage} onClose={() => { setOther(null); read() }} onChanged={() => { read(); onChanged() }} /></Suspense>}
    </>)
}

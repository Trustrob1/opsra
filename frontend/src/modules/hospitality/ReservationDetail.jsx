/**
 * frontend/src/modules/hospitality/ReservationDetail.jsx
 * HOSP-2a — one booking: who, which room, dates, money due, history, and the actions that fit its status
 * (check in, check out, change dates, move room, cancel, no-show). The server decides who may do what.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import ReservationBill from './ReservationBill'
import { ds } from '../../utils/ds'
import { card, lab, inp, btnP, btnG, btnDanger, disabled, errBox, nairaShort } from '../inventory/stockUi'
import {
  getReservation, getFolio, checkInGuest, checkOutGuest, changeDates, moveReservation, cancelReservation, markNoShow, getRoomOptions,
  hospError, hospErrorField, errorCode, toNaira, isoToday, addDays, niceDay,
} from '../../services/hospitality.service'
import Ic from './BtnIcon'
import { MinibarAsk } from './MinibarCheck'
import RoomOptions from './RoomOptions'

const STATUS = { confirmed: 'Booked', held: 'Held', checked_in: 'In house', checked_out: 'Checked out', cancelled: 'Cancelled', no_show: 'No-show', enquiry: 'Enquiry' }
const EVENT = { created: 'Booked', moved: 'Moved to another room', dates_changed: 'Dates changed', cancelled: 'Cancelled', no_show: 'Marked no-show', checked_in: 'Checked in', checked_out: 'Checked out', left_owing: 'Checked out with money owed', minibar_check_asked: 'Mini-bar check asked' }
const when = (v) => new Date(v).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

export default function ReservationDetail({ id, canAct, canManage, onClose, onChanged, initialMode = '', onOpenGroup }) {
  const [r, setR] = useState(null)
  const [err, setErr] = useState('')
  const [field, setField] = useState('')
  const [busy, setBusy] = useState(false)
  const [mode, setMode] = useState(initialMode)     // '' | checkin | dates | move | cancel (TODAY-DESK-1: the Today list can open it in checkin)
  const [form, setForm] = useState({ id_type: '', id_number: '', override_reason: '', check_in: '', check_out: '', reason: '' })
  const [needOverride, setNeedOverride] = useState(false)
  const [owedNote, setOwedNote] = useState('')     // CHECKOUT-1: the server's "still owed" message
  const billRef = useRef(null)
  const [options, setOptions] = useState(null)   // BOOKING-MOVE-1: rooms it can move to {rooms, current_total_kobo, ...}
  const [taken, setTaken] = useState(null)       // the room is taken for the new dates: {message, dates}
  const [paid, setPaid] = useState(0)
  const [counted, setCounted] = useState(0)   // a mini-bar count came in: the bill is read again
  const onCounted = useCallback(() => setCounted((n) => n + 1), [])
  const [due, setDue] = useState(null)     // TODAY-DESK-1f: what is still owed, shown while checking in

  const load = useCallback(() => {
    getReservation(id).then((x) => { setR(x); setForm((f) => ({ ...f, check_in: x.check_in, check_out: x.check_out })) }).catch((e) => setErr(hospError(e)))
  }, [id])
  useEffect(() => { load() }, [load])
  useEffect(() => {
    if (mode !== 'checkin') return
    getFolio(id).then((f) => setDue({ owed: Math.max(0, f.balance_kobo), paid: f.net_paid_kobo })).catch(() => setDue(null))
  }, [mode, id])

  const run = async (fn, after) => {
    setBusy(true); setErr(''); setField('')
    try { await fn(); setMode(''); setNeedOverride(false); load(); onChanged(); if (after) after() } catch (e) {
      setErr(hospError(e)); setField(hospErrorField(e) || '')
      if (errorCode(e) === 'NEEDS_OVERRIDE') setNeedOverride(true)
      if (errorCode(e) === 'BALANCE_DUE') { setErr(''); setOwedNote(hospError(e)); setMode('checkout') }
    } finally { setBusy(false) }
  }
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }))

  const readPaid = () => getFolio(id).then((f) => setPaid(f.net_paid_kobo)).catch(() => setPaid(0))
  const openMove = async () => {
    setMode('move'); setErr(''); setOptions(null); readPaid()
    try { setOptions(await getRoomOptions(r.id)) } catch (e) { setErr(hospError(e)) }
  }
  const openDates = () => { setMode('dates'); setErr(''); setTaken(null); setOptions(null); setForm((f) => ({ ...f, check_in: r.check_in, check_out: r.check_out })) }
  const newDates = () => ({ ...(r.status !== 'checked_in' ? { check_in: form.check_in } : {}), check_out: form.check_out })
  const setDate = (k, v) => { set(k, v); setTaken(null); setOptions(null) }
  const saveDates = async () => {
    const dates = newDates()
    setBusy(true); setErr(''); setTaken(null); setOptions(null)
    try { await changeDates(r.id, dates); setMode(''); load(); onChanged() } catch (e) {
      if (errorCode(e) !== 'DATES_BLOCKED') setErr(hospError(e))
      else {
        setTaken(`Room ${r.unit_number} is not free for those dates. Choose another room below, or pick different dates.`)
        readPaid()
        try { setOptions(await getRoomOptions(r.id, dates)) } catch (e2) { setErr(hospError(e2)) }
      }
    } finally { setBusy(false) }
  }

  const live = r && ['confirmed', 'held', 'checked_in'].includes(r.status)
  return (
    <div role="dialog" aria-modal="true" aria-label="Booking" style={{ position: 'fixed', inset: 0, background: 'rgba(15,27,45,.45)', zIndex: 60, display: 'flex', justifyContent: 'flex-end' }} onClick={onClose}>
      <div style={{ width: 'min(480px, 100%)', background: '#F7F8FA', height: '100%', overflowY: 'auto', padding: 20, boxSizing: 'border-box' }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <h2 style={{ margin: 0, fontSize: 19, color: ds.dark }}>{r ? r.guest_name : 'Booking'}</h2>
          <button type="button" style={{ ...btnG, minWidth: 42, padding: 0 }} aria-label="Close" onClick={onClose}><X size={18} /></button>
        </div>
        {err && <div style={errBox} role="alert">{err}</div>}
        {!r && !err && <div style={{ color: ds.gray }}>Loading…</div>}
        {r && (
          <div style={{ display: 'grid', gap: 12 }}>
            <div style={card}>
              <div style={{ fontWeight: 600, color: ds.dark }}>{STATUS[r.status] || r.status} · Room {r.unit_number} <span style={{ color: ds.gray, fontWeight: 400 }}>({r.type_name})</span></div>
              <div style={{ color: ds.dark, marginTop: 4 }}>{niceDay(r.check_in)} to {niceDay(r.check_out)} · {r.nights} night{r.nights === 1 ? '' : 's'}</div>
              <div style={{ color: ds.gray, fontSize: 14, marginTop: 4 }}>{r.adults} adult{r.adults === 1 ? '' : 's'}{r.children ? `, ${r.children} child${r.children === 1 ? '' : 'ren'}` : ''}{r.guest_phone ? ` · ${r.guest_phone}` : ''}{r.guest_email ? ` · ${r.guest_email}` : ''}</div>
              <div style={{ marginTop: 8, color: ds.dark }}>Total {nairaShort(toNaira(r.total_kobo))}{r.deposit_due_kobo > 0 ? ` · deposit due ${nairaShort(toNaira(r.deposit_due_kobo))}` : ''}</div>
              {r.guest_id_type && <div style={{ color: ds.gray, fontSize: 14, marginTop: 4 }}>ID: {r.guest_id_type} {r.guest_id_number}</div>}
              {r.notes && <div style={{ color: ds.gray, fontSize: 14, marginTop: 6 }}>{r.notes}</div>}
              {r.group_id && onOpenGroup && <button type="button" style={{ ...btnG, marginTop: 10 }} onClick={() => onOpenGroup(r.group_id, r.property_id)}><Ic n="group" />Part of a group booking · see all rooms</button>}
            </div>

            <div ref={billRef}><ReservationBill key={`${r.check_in}-${r.check_out}-${r.status}-${r.unit_id}-${counted}`} reservationId={r.id} propertyId={r.property_id} status={r.status} canAct={canAct} canManage={canManage} onChanged={onChanged} /></div>

            {canAct && r.status === 'checked_in' && !mode && <MinibarAsk key={r.unit_id} reservationId={r.id} onAnswered={onCounted} />}

            {canAct && live && !mode && (
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {r.status !== 'checked_in' && <button type="button" style={btnP} onClick={() => setMode('checkin')}><Ic n="checkin" />Check in</button>}
                {r.status === 'checked_in' && <button type="button" style={btnP} disabled={busy} onClick={() => run(() => checkOutGuest(r.id))}><Ic n="checkout" />Check out</button>}
                <button type="button" style={btnG} onClick={openDates}><Ic n="dates" />{r.status === 'checked_in' ? 'Change departure' : 'Change dates'}</button>
                <button type="button" style={btnG} onClick={openMove}><Ic n="move" />Move room</button>
                {r.status !== 'checked_in' && <button type="button" style={btnG} onClick={() => setMode('cancel')}><Ic n="cancel" />Cancel booking</button>}
                {r.status !== 'checked_in' && r.check_in <= isoToday() && <button type="button" style={btnG} disabled={busy} onClick={() => setMode('noshow')}><Ic n="noshow" />No-show</button>}
              </div>)}

            {mode === 'checkin' && (
              <div style={card}>
                {due && (due.owed > 0
                  ? <div role="status" style={{ background: '#FBE4E4', color: '#9B1C1C', borderRadius: 8, padding: '8px 12px', marginBottom: 10, fontSize: 14, fontWeight: 600 }}>{nairaShort(toNaira(due.owed))} still to pay{due.paid > 0 ? ` (${nairaShort(toNaira(due.paid))} already paid)` : ''}. Take it in the Bill above, before or after checking in.</div>
                  : <div role="status" style={{ background: '#DDF3E6', color: '#136B3A', borderRadius: 8, padding: '8px 12px', marginBottom: 10, fontSize: 14, fontWeight: 600 }}>Paid in full.</div>)}
                <p style={{ margin: '0 0 10px', color: ds.gray, fontSize: 14 }}>If your settings ask for the guest’s ID, enter it here.</p>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
                  <div><label style={lab} htmlFor="ci-t">ID type</label><input id="ci-t" style={inp} maxLength={40} value={form.id_type} onChange={(e) => set('id_type', e.target.value)} /></div>
                  <div><label style={lab} htmlFor="ci-n">ID number</label><input id="ci-n" style={{ ...inp, ...(field === 'id_number' ? { borderColor: '#C53030' } : {}) }} maxLength={60} value={form.id_number} onChange={(e) => set('id_number', e.target.value)} /></div>
                </div>
                {needOverride && (
                  <div style={{ marginTop: 10 }}>
                    <label style={lab} htmlFor="ci-o">{canManage ? 'Reason for checking in a room that isn’t ready' : 'A manager must approve this'}</label>
                    <input id="ci-o" style={inp} maxLength={300} disabled={!canManage} value={form.override_reason} onChange={(e) => set('override_reason', e.target.value)} />
                  </div>)}
                <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
                  <button type="button" style={disabled(btnP, busy)} disabled={busy}
                    onClick={() => run(() => checkInGuest(r.id, { id_type: form.id_type.trim() || null, id_number: form.id_number.trim() || null, override_reason: form.override_reason.trim() || null }))}><Ic n="checkin" />Check in</button>
                  <button type="button" style={btnG} onClick={() => { setMode(''); setNeedOverride(false) }}><Ic n="back" />Back</button>
                </div>
              </div>)}

            {mode === 'checkout' && (
              <div style={card}>
                <div role="alert" style={{ ...errBox, marginBottom: 10 }}>{owedNote}</div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button type="button" style={btnP} onClick={() => { setMode(''); billRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }}><Ic n="pay" />Take payment</button>
                  <button type="button" style={btnG} onClick={() => setMode('')}><Ic n="back" />Back</button>
                </div>
                {canManage ? (
                  <div style={{ marginTop: 14, borderTop: `1px solid ${ds.border}`, paddingTop: 10 }}>
                    <label style={lab} htmlFor="co-r">Check out with money still owed: why?</label>
                    <input id="co-r" style={inp} maxLength={300} value={form.reason} onChange={(e) => set('reason', e.target.value)} placeholder="For example: company pays on invoice" />
                    <button type="button" style={{ ...disabled(btnDanger, busy || form.reason.trim().length < 3), marginTop: 8 }} disabled={busy || form.reason.trim().length < 3}
                      onClick={() => run(() => checkOutGuest(r.id, form.reason.trim()))}><Ic n="checkout" />Check out anyway</button>
                  </div>) : <p style={{ margin: '10px 0 0', color: ds.gray, fontSize: 14 }}>Only a manager can check a guest out while money is owed.</p>}
              </div>)}

            {mode === 'dates' && (
              <div style={card}>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
                  {r.status !== 'checked_in' && <div><label style={lab} htmlFor="dt-i">Check-in</label><input id="dt-i" style={inp} type="date" min={isoToday()} value={form.check_in} onChange={(e) => setDate('check_in', e.target.value)} /></div>}
                  <div><label style={lab} htmlFor="dt-o">Check-out</label><input id="dt-o" style={inp} type="date" min={addDays(form.check_in || r.check_in, 1)} value={form.check_out} onChange={(e) => setDate('check_out', e.target.value)} /></div>
                </div>
                <p style={{ margin: '10px 0 0', color: ds.gray, fontSize: 13.5 }}>Nights already priced keep their price; new nights use today’s rates.</p>
                <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
                  <button type="button" style={disabled(btnP, busy)} disabled={busy} onClick={saveDates}><Ic n="save" />Save dates</button>
                  <button type="button" style={btnG} onClick={() => { setMode(''); setErr('') }}><Ic n="back" />Back</button>
                </div>
                {taken && (
                  <div style={{ marginTop: 12 }}>
                    <div role="alert" style={{ ...errBox, marginBottom: 10 }}>{taken}</div>
                    {options && <RoomOptions data={options} busy={busy} withDates paidKobo={paid}
                      onMove={(unit_id, keep_price) => run(() => changeDates(r.id, { ...newDates(), unit_id, keep_price }), () => setTaken(null))} />}
                  </div>)}
              </div>)}

            {mode === 'move' && (
              <div style={card}>
                <div style={{ ...lab, marginBottom: 8 }}>Move to a free room</div>{err && <div style={errBox} role="alert">{err}</div>}
                {!options && !err && <p style={{ margin: 0, color: ds.gray }}>Loading…</p>}
                {options && <RoomOptions data={options} busy={busy} paidKobo={paid} onMove={(unit_id, keep) => run(() => moveReservation(r.id, unit_id, keep))} />}
                <div style={{ marginTop: 12 }}><button type="button" style={btnG} onClick={() => setMode('')}><Ic n="back" />Back</button></div>
              </div>)}

            {mode === 'cancel' && (
              <div style={card}>
                <label style={lab} htmlFor="cn-r">Why is it being cancelled? (required)</label>
                <input id="cn-r" style={inp} maxLength={500} value={form.reason} onChange={(e) => set('reason', e.target.value)} />
                <p style={{ margin: '10px 0 0', color: ds.gray, fontSize: 13.5 }}>The room becomes free straight away. Any money already paid stays on the bill; a manager can record a refund there.</p>
                <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
                  <button type="button" style={disabled(btnDanger, busy || form.reason.trim().length < 3)} disabled={busy || form.reason.trim().length < 3} onClick={() => run(() => cancelReservation(r.id, form.reason.trim()))}><Ic n="cancel" />Cancel this booking</button>
                  <button type="button" style={btnG} onClick={() => setMode('')}><Ic n="back" />Keep it</button>
                </div>
              </div>)}

            {mode === 'noshow' && (
              <div style={card}>
                <label style={lab} htmlFor="ns-r">Why is the guest a no-show? (required)</label>
                <input id="ns-r" style={inp} maxLength={500} value={form.reason} onChange={(e) => set('reason', e.target.value)} placeholder="For example: phone off, did not arrive" />
                <p style={{ margin: '10px 0 0', color: ds.gray, fontSize: 13.5 }}>The room becomes free straight away. Any money already paid stays on the bill.</p>
                <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
                  <button type="button" style={disabled(btnDanger, busy || form.reason.trim().length < 3)} disabled={busy || form.reason.trim().length < 3} onClick={() => run(() => markNoShow(r.id, form.reason.trim()))}><Ic n="noshow" />Mark as no-show</button>
                  <button type="button" style={btnG} onClick={() => setMode('')}><Ic n="back" />Keep it</button>
                </div>
              </div>)}

            <div style={card}>
              <div style={{ ...lab, marginBottom: 8 }}>History</div>
              {(r.events || []).map((e) => <div key={e.id} style={{ fontSize: 14, color: ds.dark, padding: '3px 0' }}>{EVENT[e.kind] || e.kind} <span style={{ color: ds.gray }}>· {when(e.created_at)}{e.kind === 'left_owing' && e.detail ? ` · ${nairaShort(toNaira(e.detail.amount_kobo))}${e.detail.reason ? ` · ${e.detail.reason}` : ''}` : ''}</span></div>)}
            </div>
          </div>)}
      </div>
    </div>
  )
}

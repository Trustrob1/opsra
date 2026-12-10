/**
 * frontend/src/modules/hospitality/ReservationDetail.jsx
 * HOSP-2a — one booking: who, which room, dates, money due, history, and the actions that fit its status
 * (check in, check out, change dates, move room, cancel, no-show). The server decides who may do what.
 * LEDGER-1: wide screens show money and actions on the left and the statement on the right; narrow screens show the money and
 * main actions on top, then Bill, Booking and History tabs.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import ReservationBill from './ReservationBill'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { card, lab, inp, btnP, btnG, btnDanger, disabled, errBox, nairaShort } from '../inventory/stockUi'
import {
  getReservation, getFolio, checkInGuest, checkOutGuest, changeDates, moveReservation, cancelReservation, markNoShow, getRoomOptions,
  hospError, hospErrorField, errorCode, toNaira, isoToday, addDays, niceDay,
} from '../../services/hospitality.service'
import Ic from './BtnIcon'
import { MinibarAsk } from './MinibarCheck'
import RoomOptions from './RoomOptions'

const STATUS = { confirmed: 'Booked', held: 'Held', checked_in: 'In house', checked_out: 'Checked out', cancelled: 'Cancelled', no_show: 'No-show', enquiry: 'Enquiry' }
const EVENT = { created: 'Booked', moved: 'Moved to another room', dates_changed: 'Dates changed', cancelled: 'Cancelled', no_show: 'Marked no-show', checked_in: 'Checked in', checked_out: 'Checked out', left_owing: 'Checked out with money owed', minibar_check_asked: 'Mini-bar check asked', payment_taken: 'Payment taken', advance_taken: 'Advance taken', refund_paid: 'Money returned', left_holding: 'Checked out with money to return', money_kept: 'Money kept by the hotel', charge_added: 'Extra added', discount_given: 'Discount given', entry_voided: 'Bill line voided', payment_voided: 'Payment voided', statement_sent: 'Statement sent' }
const WITH_AMOUNT = ['left_owing', 'left_holding', 'money_kept', 'payment_taken', 'advance_taken', 'refund_paid', 'charge_added', 'discount_given', 'entry_voided']
const when = (v) => new Date(v).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

export default function ReservationDetail({ id, canAct, canManage, onClose, onChanged, initialMode = '', onOpenGroup }) {
  const [r, setR] = useState(null)
  const [err, setErr] = useState('')
  const [field, setField] = useState('')
  const [busy, setBusy] = useState(false)
  const [mode, setModeRaw] = useState(initialMode)  // '' | checkin | checkout | holding | dates | move | cancel | noshow (TODAY-DESK-1: the Today list can open it in checkin)
  const [request, setRequest] = useState(null)      // asks the money part to open or close a form
  const [tab, setTab] = useState('bill')            // narrow screens
  const wide = !useIsMobile(900)
  const [form, setForm] = useState({ id_type: '', id_number: '', override_reason: '', check_in: '', check_out: '', reason: '' })
  const [needOverride, setNeedOverride] = useState(false)
  const [owedNote, setOwedNote] = useState('')     // CHECKOUT-1 / LEDGER-1: why the server stopped the check-out
  const topRef = useRef(null)
  const [options, setOptions] = useState(null)   // BOOKING-MOVE-1: rooms it can move to {rooms, current_total_kobo, ...}
  const [taken, setTaken] = useState(null)       // the room is taken for the new dates: {message, dates}
  const [paid, setPaid] = useState(0)
  const [counted, setCounted] = useState(0)   // a mini-bar count came in: the bill is read again
  const onCounted = useCallback(() => setCounted((n) => n + 1), [])
  const [due, setDue] = useState(null)     // TODAY-DESK-1f: what is still owed, shown while checking in

  const ask = useCallback((m) => setRequest((x) => ({ mode: m, n: (x?.n || 0) + 1 })), [])
  const setMode = useCallback((m) => { setModeRaw(m); if (m) ask('close') }, [ask])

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
      if (errorCode(e) === 'MONEY_HELD') { setErr(''); setOwedNote(hospError(e)); setMode('holding') }
    } finally { setBusy(false) }
  }
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }))

  useEffect(() => { if (mode || ['pay', 'refund-out'].includes(request?.mode)) topRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }) }, [mode, request])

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

  const stay = live && canAct && (r.status === 'checked_in'
    ? <button key="out" type="button" style={btnG} disabled={busy} onClick={() => run(() => checkOutGuest(r.id))}><Ic n="checkout" />Check out</button>
    : <button key="in" type="button" style={btnP} onClick={() => setMode('checkin')}><Ic n="checkin" />Check in</button>)
  const changes = live && canAct && [
    <button key="dates" type="button" style={btnG} onClick={openDates}><Ic n="dates" />{r.status === 'checked_in' ? 'Change departure' : 'Change dates'}</button>,
    <button key="move" type="button" style={btnG} onClick={openMove}><Ic n="move" />Move room</button>,
    r.status !== 'checked_in' && <button key="cancel" type="button" style={btnG} onClick={() => setMode('cancel')}><Ic n="cancel" />Cancel booking</button>,
    r.status !== 'checked_in' && r.check_in <= isoToday() && <button key="noshow" type="button" style={btnG} disabled={busy} onClick={() => setMode('noshow')}><Ic n="noshow" />No-show</button>,
  ]

  const forms = r && mode && (
    <>
            {mode === 'checkin' && (
              <div style={card}>
                {due && (due.owed > 0
                  ? <div role="status" style={{ background: '#FBE4E4', color: '#9B1C1C', borderRadius: 8, padding: '8px 12px', marginBottom: 10, fontSize: 14, fontWeight: 600 }}>{nairaShort(toNaira(due.owed))} still to pay{due.paid > 0 ? ` (${nairaShort(toNaira(due.paid))} already paid)` : ''}. Use Take payment, before or after checking in.</div>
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
                  <button type="button" style={btnP} onClick={() => { setModeRaw(''); ask('pay') }}><Ic n="pay" />Take payment</button>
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

            {mode === 'holding' && (
              <div style={card}>
                <div role="alert" style={{ ...errBox, marginBottom: 10 }}>{owedNote}</div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {canManage && <button type="button" style={btnP} onClick={() => { setModeRaw(''); ask('refund-out') }}><Ic n="refund" />Return the money</button>}
                  <button type="button" style={btnG} onClick={() => setMode('')}><Ic n="back" />Back</button>
                </div>
                {canManage ? (
                  <div style={{ marginTop: 14, borderTop: `1px solid ${ds.border}`, paddingTop: 10 }}>
                    <label style={lab} htmlFor="co-h">Check out and return it later: why?</label>
                    <input id="co-h" style={inp} maxLength={300} value={form.reason} onChange={(e) => set('reason', e.target.value)} placeholder="For example: guest collects it tomorrow" />
                    <button type="button" style={{ ...disabled(btnG, busy || form.reason.trim().length < 3), marginTop: 8 }} disabled={busy || form.reason.trim().length < 3}
                      onClick={() => run(() => checkOutGuest(r.id, form.reason.trim()))}><Ic n="checkout" />Check out, keep on Money to return</button>
                  </div>) : <p style={{ margin: '10px 0 0', color: ds.gray, fontSize: 14 }}>Only a manager can check a guest out while the hotel holds their money.</p>}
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

    </>)

  const details = r && (
    <div style={card}>
      <div style={{ fontWeight: 600, color: ds.dark }}>{niceDay(r.check_in)} to {niceDay(r.check_out)} · {r.nights} night{r.nights === 1 ? '' : 's'}</div>
      <div style={{ color: ds.gray, fontSize: 14, marginTop: 4 }}>{r.adults} adult{r.adults === 1 ? '' : 's'}{r.children ? `, ${r.children} child${r.children === 1 ? '' : 'ren'}` : ''}{r.guest_phone ? ` · ${r.guest_phone}` : ''}{r.guest_email ? ` · ${r.guest_email}` : ''}</div>
      <div style={{ marginTop: 8, color: ds.dark, fontSize: 14 }}>Room total {nairaShort(toNaira(r.total_kobo))}{r.deposit_due_kobo > 0 ? ` · deposit due ${nairaShort(toNaira(r.deposit_due_kobo))}` : ''}</div>
      {r.guest_id_type && <div style={{ color: ds.gray, fontSize: 14, marginTop: 4 }}>ID: {r.guest_id_type} {r.guest_id_number}</div>}
      {r.notes && <div style={{ color: ds.gray, fontSize: 14, marginTop: 6 }}>{r.notes}</div>}
      {r.group_id && onOpenGroup && <button type="button" style={{ ...btnG, marginTop: 10 }} onClick={() => onOpenGroup(r.group_id, r.property_id)}><Ic n="group" />Part of a group booking · see all rooms</button>}
    </div>)

  const history = r && (
    <div style={card}>
      <div style={{ ...lab, marginBottom: 8 }}>History</div>
      {(r.events || []).map((e) => <div key={e.id} style={{ fontSize: 14, color: ds.dark, padding: '3px 0' }}>{EVENT[e.kind] || e.kind.replace(/_/g, ' ')} <span style={{ color: ds.gray }}>· {when(e.created_at)}{WITH_AMOUNT.includes(e.kind) && e.detail?.amount_kobo ? ` · ${nairaShort(toNaira(e.detail.amount_kobo))}` : ''}{['left_owing', 'left_holding', 'money_kept'].includes(e.kind) && e.detail?.reason ? ` · ${e.detail.reason}` : ''}</span></div>)}
    </div>)

  const minibar = r && canAct && r.status === 'checked_in' && !mode && <MinibarAsk key={r.unit_id} reservationId={r.id} onAnswered={onCounted} />
  const wrap = (list) => <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>{list}</div>
  const stack = (list) => <div style={{ display: 'grid', gap: 8 }}>{list}</div>
  const sub = r && `${STATUS[r.status] || r.status} · Room ${r.unit_number} (${r.type_name}) · ${niceDay(r.check_in)} to ${niceDay(r.check_out)}`
  const pill = (id, label) => <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
    style={{ flex: 1, minHeight: 44, background: 'none', border: 0, borderBottom: `3px solid ${tab === id ? ds.teal : 'transparent'}`, color: tab === id ? ds.dark : ds.gray, fontWeight: tab === id ? 700 : 600, fontSize: 14, fontFamily: 'inherit', cursor: 'pointer' }}>{label}</button>

  return (
    <div role="dialog" aria-modal="true" aria-label="Booking" style={{ position: 'fixed', inset: 0, background: 'rgba(15,27,45,.45)', zIndex: 60, display: 'flex', justifyContent: 'flex-end' }} onClick={onClose}>
      <div style={{ width: wide ? 'min(1060px, 100%)' : 'min(560px, 100%)', background: '#F7F8FA', height: '100%', overflowY: 'auto', padding: wide ? 20 : 14, boxSizing: 'border-box' }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, marginBottom: 12 }}>
          <div><h2 style={{ margin: 0, fontSize: 20, color: ds.dark }}>{r ? r.guest_name : 'Booking'}</h2>{sub && <div style={{ color: ds.gray, fontSize: 13.5, marginTop: 2 }}>{sub}</div>}</div>
          <button type="button" style={{ ...btnG, minWidth: 42, padding: 0 }} aria-label="Close" onClick={onClose}><X size={18} /></button>
        </div>
        {err && <div style={errBox} role="alert">{err}</div>}
        {!r && !err && <div style={{ color: ds.gray }}>Loading…</div>}
        {r && (
          <ReservationBill reservation={r} version={`${r.check_in}-${r.check_out}-${r.status}-${r.unit_id}-${r.total_kobo}-${counted}`} request={request} wide={wide}
            canAct={canAct} canManage={canManage} onChanged={() => { load(); onChanged() }} onOpenForm={() => setModeRaw('')}>
            {({ summary, money, tools, form: billForm, table }) => (wide ? (
              <div style={{ display: 'flex', gap: 16, alignItems: 'flex-start' }}>
                <div style={{ width: 300, flex: 'none', display: 'grid', gap: 10 }}>
                  {summary}
                  {stack([money, stay, tools, changes])}
                  {minibar}
                  {details}
                  {history}
                </div>
                <div style={{ flex: 1, minWidth: 0, display: 'grid', gap: 12 }}>
                  <div ref={topRef} />
                  {forms || billForm}
                  {table}
                </div>
              </div>
            ) : (
              <div style={{ display: 'grid', gap: 10 }}>
                {summary}
                {wrap([money, stay])}
                <div ref={topRef} />
                {forms || billForm}
                <div role="tablist" aria-label="Booking sections" style={{ display: 'flex', borderBottom: `1px solid ${ds.border}` }}>{pill('bill', 'Bill')}{pill('booking', 'Booking')}{pill('history', 'History')}</div>
                {tab === 'bill' && <>{table}{wrap(tools)}</>}
                {tab === 'booking' && <>{details}{wrap(changes)}{minibar}</>}
                {tab === 'history' && history}
              </div>
            ))}
          </ReservationBill>)}
      </div>
    </div>
  )
}

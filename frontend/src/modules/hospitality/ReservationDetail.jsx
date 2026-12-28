/**
 * frontend/src/modules/hospitality/ReservationDetail.jsx
 * HOSP-2a — one booking: who, which room, dates, money due, history, and the actions that fit its status
 * (check in, check out, change dates, move room, cancel, no-show). The server decides who may do what.
 * LEDGER-4: it fills the whole screen. The money is across the top, the statement beside the guest, stay and history cards.
 * ACTIONS-A: on wide screens every main action is a button in a bar under the money (More holds only cancel and no-show).
 * Phones: the main buttons sit at the bottom. Forms open in a box on top.
 */
import { roomLabel } from './roomName'
import { isOverdue, statusText, OVERDUE_LOOK } from './overdue'   // OVERDUE-1
import IdTypeSelect from './IdTypeSelect'
import Loading from '../../components/Loading'
import { useCallback, useEffect, useRef, useState } from 'react'
import { roomLinkNote, roomPinNote } from './bookingsLogic'
import RoomPinCard from './RoomPinCard'
import { createPortal } from 'react-dom'
import { ArrowLeft, ChevronDown, MoreHorizontal } from 'lucide-react'
import ReservationBill from './ReservationBill'
import StaffTip from './StaffTip'   // STAFF-TIPS-1
import { bookedPast, dayText } from './tipLogic'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { card, lab, inp, btnP, btnG, btnDanger, disabled, errBox, nairaShort } from '../inventory/stockUi'
import {
  getReservation, getFolio, checkInGuest, checkOutGuest, undoCheckOut, changeDates, moveReservation, cancelReservation, markNoShow, getRoomOptions,
  hospError, hospErrorField, errorCode, toNaira, isoToday, addDays, niceDay,
} from '../../services/hospitality.service'
import Ic from './BtnIcon'
import { isHours, stayRange, hoursText } from './shortStayLogic'     // SHORT-STAY-2
import { addShortStayTime } from '../../services/hospitality.service'
import { MinibarAsk } from './MinibarCheck'
import NextNight from './NextNight'   // JOIN-STAY-1
import RoomOptions from './RoomOptions'
import CheckOutRefund from './CheckOutRefund'   // REFUND-1
import LongStayPanel from './LongStayPanel'     // LONG-STAY-1
import { CautionSettle, DepositPanel } from './CautionUi'     // CAUTION-1
import { readyToLeave, split } from './cautionLogic'
import { EMPTY_REFUND, refundBody, refundWhy } from './refundLogic'
import { askRoomCheck, getCaution } from '../../services/hospitality.service'
import { getLongStay, setLeavingDate, getRefundRequest } from '../../services/hospitality.service'
import { Dialog, MoreMenu, GuestCard, StayCard, HistoryCard } from './BookingScreenParts'

const STATUS = { confirmed: 'Booked', held: 'Held', checked_in: 'In house', checked_out: 'Checked out', cancelled: 'Cancelled', no_show: 'No-show', enquiry: 'Enquiry' }

export default function ReservationDetail({ id, canAct, canManage, onClose, onChanged, initialMode = '', onOpenGroup, onRebook }) {
  const [r, setR] = useState(null)
  const [err, setErr] = useState('')
  const [field, setField] = useState('')
  const [busy, setBusy] = useState(false)
  const [mode, setModeRaw] = useState(['pay', 'charge', 'move', 'checkout'].includes(initialMode) ? '' : initialMode)  // '' | checkin | checkout | holding | dates | move | cancel | noshow (TODAY-DESK-1: the Today list can open it in checkin)
  const [request, setRequest] = useState(null)      // asks the money part to open or close a form
  const [tab, setTab] = useState('bill')            // phones
  const [more, setMore] = useState(false)
  const shell = useCallback((el) => { if (el && !el.contains(document.activeElement)) el.focus() }, [])   // so Escape works straight away
  const wide = !useIsMobile(900)
  const phone = !wide
  const [form, setForm] = useState({ id_type: '', id_number: '', override_reason: '', check_in: '', check_out: '', reason: '' })
  const [needOverride, setNeedOverride] = useState(false)
  const [linkNote, setLinkNote] = useState('')       // PAYPAGE-1: shown after a check-in when no room link was emailed
  const [owedNote, setOwedNote] = useState('')     // CHECKOUT-1 / LEDGER-1: why the server stopped the check-out
  const [options, setOptions] = useState(null)   // BOOKING-MOVE-1: rooms it can move to {rooms, current_total_kobo, ...}
  const [taken, setTaken] = useState(null)       // the room is taken for the new dates: {message, dates}
  const [paid, setPaid] = useState(0)
  const [owing, setOwing] = useState(0)
  const [counted, setCounted] = useState(0)   // a mini-bar count came in: the bill is read again
  const [extra, setExtra] = useState(1)       // SHORT-STAY-2: hours being added
  const onCounted = useCallback(() => setCounted((n) => n + 1), [])
  const [long, setLong] = useState(null)     // LONG-STAY-1: the terms and how far the money reaches
  const [leaving, setLeaving] = useState('')
  const [kept, setKept] = useState(0)        // unused money the hotel's long stay rule would keep
  const [due, setDue] = useState(null)     // TODAY-DESK-1f: what is still owed, shown while checking in

  const [dep, setDep] = useState(null)       // CAUTION-1: the damage deposit
  const [depTick, setDepTick] = useState(0)
  const [settle, setSettle] = useState({ use_for_bill: false, return_method: '', refund: EMPTY_REFUND })
  const [balance, setBalance] = useState(0)
  const ask = useCallback((m) => setRequest((x) => ({ mode: m, n: (x?.n || 0) + 1 })), [])
  const setMode = useCallback((m) => { setModeRaw(m); if (m) ask('close') }, [ask])

  const load = useCallback(() => {
    getReservation(id).then((x) => { setR(x); setForm((f) => ({ ...f, check_in: x.check_in, check_out: x.check_out })) }).catch((e) => setErr(hospError(e)))
  }, [id])
  useEffect(() => { load() }, [load])
  useEffect(() => { getCaution(id).then(setDep).catch(() => setDep(null)) }, [id, r, depTick])
  useEffect(() => {
    if (!['confirmout', 'checkout', 'holding'].includes(mode)) return
    getFolio(id).then((f) => setBalance(f.balance_kobo)).catch(() => setBalance(0))
  }, [mode, id, depTick])
  const [moneyTick, setMoneyTick] = useState(0)
  useEffect(() => {
    if (!r?.long_stay) { setLong(null); return }
    getLongStay(r.id).then(setLong).catch(() => setLong(null))
  }, [r, moneyTick])
  useEffect(() => {
    if (mode !== 'checkin') return
    getFolio(id).then((f) => setDue({ owed: Math.max(0, f.balance_kobo), paid: f.net_paid_kobo })).catch(() => setDue(null))
  }, [mode, id])

  useEffect(() => {
    setKept(0)
    if (mode !== 'confirmout' || !r?.long_stay) return
    getRefundRequest(id).then((x) => setKept(x.long_kept_kobo || 0)).catch(() => {})
  }, [mode, id, r])

  const run = async (fn, after) => {
    setBusy(true); setErr(''); setField('')
    try { await fn(); setMode(''); setNeedOverride(false); load(); onChanged(); if (after) after() } catch (e) {
      setErr(hospError(e)); setField(hospErrorField(e) || '')
      if (errorCode(e) === 'NEEDS_OVERRIDE') setNeedOverride(true)
      if (errorCode(e) === 'BALANCE_DUE') { setErr(''); setOwedNote(hospError(e)); setMode('checkout'); load(); onChanged() }     // time over is put on the bill first
      if (errorCode(e) === 'MONEY_HELD') { setErr(''); setOwedNote(hospError(e)); setMode('holding') }
    } finally { setBusy(false) }
  }
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }))
  // CAUTION-1: what goes with a check-out, and why it can't happen yet
  const holds = dep?.deposit?.status === 'held'
  const depBlocked = holds && !readyToLeave(dep.deposit) ? (dep.deposit.check_status === 'damage' ? 'A manager must approve the damage charge first.' : 'The room must be checked first.') : ''
  const cautionOut = holds ? { use_for_bill: settle.use_for_bill, ...(settle.return_method ? { return_method: settle.return_method } : {}), ...(settle.return_method === 'refund' ? { refund: refundBody(settle.refund) } : {}) } : null
  const goesBack = holds ? split(dep.deposit.left_kobo, Math.max(0, balance), settle.use_for_bill).back : 0
  const settleWhy = goesBack > 0 && !settle.return_method ? 'Choose how the deposit goes back.' : holds && settle.return_method === 'refund' ? refundWhy(settle.refund) : ''
  const outExtra = cautionOut ? { caution: cautionOut } : undefined


  const readPaid = () => getFolio(id).then((f) => { setPaid(f.net_paid_kobo); setOwing(f.balance_kobo || 0) }).catch(() => { setPaid(0); setOwing(0) })
  // MOVE-GUARD-1: a guest due to leave can only be moved by adding tonight, so the new room always gets priced
  const dueToLeave = () => r?.status === 'checked_in' && r.kind !== 'hours' && !r.open_ended && r.check_out <= isoToday()
  const tomorrow = () => addDays(isoToday(), 1)
  const openMove = async () => {
    setMode('move'); setErr(''); setOptions(null); readPaid()
    try { setOptions(await getRoomOptions(r.id, dueToLeave() ? { check_out: tomorrow() } : {})) } catch (e) { setErr(hospError(e)) }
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
        setTaken(`${roomLabel(r.unit_number)} is not free for those dates. Choose another room below, or pick different dates.`)
        readPaid()
        try { setOptions(await getRoomOptions(r.id, dates)) } catch (e2) { setErr(hospError(e2)) }
      }
    } finally { setBusy(false) }
  }

  // TODAY-3: the Today screen can open the booking straight on a payment, an extra or a room move
  const started = useRef(false)
  useEffect(() => {
    if (!r || started.current) return
    started.current = true
    if (initialMode === 'move') openMove()
    else if (initialMode === 'dates' && isHours(r)) setModeRaw('addtime')     // SHORT-STAY-2: "Extend" adds hours to a short stay
    else if (initialMode === 'pay' || initialMode === 'charge') ask(initialMode)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once, when the booking has loaded
  }, [r])

  const closeForm = () => { setMode(''); setNeedOverride(false); setErr('') }
  // the page behind stays put while the booking is open
  useEffect(() => { const was = document.body.style.overflow; document.body.style.overflow = 'hidden'; return () => { document.body.style.overflow = was } }, [])

  const forms = r && mode && (
    <>
            {err && <div style={errBox} role="alert">{err}</div>}
            {mode === 'checkin' && (
              <div>
                {due && (due.owed > 0
                  ? <div role="status" style={{ background: '#FBE4E4', color: '#9B1C1C', borderRadius: 8, padding: '8px 12px', marginBottom: 10, fontSize: 14, fontWeight: 600 }}>{nairaShort(toNaira(due.owed))} still to pay{due.paid > 0 ? ` (${nairaShort(toNaira(due.paid))} already paid)` : ''}. Use Take payment, before or after checking in.</div>
                  : <div role="status" style={{ background: '#DDF3E6', color: '#136B3A', borderRadius: 8, padding: '8px 12px', marginBottom: 10, fontSize: 14, fontWeight: 600 }}>Paid in full.</div>)}
                <p style={{ margin: '0 0 10px', color: ds.gray, fontSize: 14 }}>If your settings ask for the guest’s ID, enter it here.</p>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
                  <div><label style={lab} htmlFor="ci-t">ID type</label><IdTypeSelect id="ci-t" style={inp} value={form.id_type} onChange={(v) => set('id_type', v)} /></div>
                  <div><label style={lab} htmlFor="ci-n">ID number</label><input id="ci-n" style={{ ...inp, ...(field === 'id_number' ? { borderColor: '#C53030' } : {}) }} maxLength={60} value={form.id_number} onChange={(e) => set('id_number', e.target.value)} /></div>
                </div>
                {needOverride && (
                  <div style={{ marginTop: 10 }}>
                    <label style={lab} htmlFor="ci-o">{canManage ? 'Reason for checking in a room that isn’t ready' : 'A manager must approve this'}</label>
                    <input id="ci-o" style={inp} maxLength={300} disabled={!canManage} value={form.override_reason} onChange={(e) => set('override_reason', e.target.value)} />
                  </div>)}
                {dep?.needed && <div role="status" style={{ background: '#FEF3C7', color: '#92400E', borderRadius: 8, padding: '8px 12px', marginTop: 10, fontSize: 14, fontWeight: 700 }}>Take the {nairaShort(toNaira(dep.due_kobo))} caution deposit first (see Caution deposit).</div>}
                <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
                  <button type="button" style={disabled(btnP, busy || !!dep?.needed)} disabled={busy || !!dep?.needed}
                    onClick={() => run(async () => { const x = await checkInGuest(r.id, { id_type: form.id_type.trim() || null, id_number: form.id_number.trim() || null, override_reason: form.override_reason.trim() || null }); setLinkNote([roomLinkNote(x?.room_link), roomPinNote(x?.room_pin)].filter(Boolean).join(' ')) })}><Ic n="checkin" />Check in</button>
                  <button type="button" style={btnG} onClick={() => { setMode(''); setNeedOverride(false) }}><Ic n="back" />Back</button>
                </div>
              </div>)}

            {holds && ['confirmout', 'checkout', 'holding'].includes(mode) && ['none', 'asked'].includes(dep.deposit.check_status) && (
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}>
                {dep.deposit.check_status === 'none'
                  ? <button type="button" style={disabled(btnP, busy)} disabled={busy} onClick={async () => {
                    setBusy(true); setErr('')
                    try { await askRoomCheck(r.id); setDepTick((n) => n + 1); setCounted((n) => n + 1) } catch (e) { setErr(hospError(e)) } finally { setBusy(false) }
                  }}>Ask for a room check</button>
                  : <span role="status" style={{ fontSize: 14, color: '#92400E', fontWeight: 700 }}>Room check asked. Record the result on the deposit card.</span>}
              </div>)}

            {mode === 'confirmout' && (
              <div>
                <p style={{ margin: 0, fontSize: 15 }}>Has {r.guest_name} left {roomLabel(r.unit_number)}?</p>
                {bookedPast(r, isoToday()) && <div style={{ marginTop: 10 }}><StaffTip title={`Booked until ${dayText(bookedPast(r, isoToday()))}.`}>Check that this is the right room before checking out.</StaffTip></div>}
                {depBlocked && <p role="status" style={{ margin: '10px 0 0', fontSize: 14, color: '#92400E', fontWeight: 700 }}>{depBlocked}</p>}
                {holds && !depBlocked && <div style={{ marginTop: 10 }}><CautionSettle dep={dep} balanceKobo={balance} value={settle} onChange={setSettle} /></div>}
                {settleWhy && <p role="status" style={{ margin: '8px 0 0', color: ds.gray, fontSize: 13 }}>{settleWhy}</p>}
                {kept > 0 && <p role="alert" style={{ margin: '10px 0 0', fontSize: 14, color: '#9B1C1C', fontWeight: 700 }}>This hotel does not refund the paid period. {nairaShort(toNaira(kept))} unused will be kept.</p>}
                <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
                  <button type="button" style={disabled(btnP, busy || !!depBlocked || !!settleWhy)} disabled={busy || !!depBlocked || !!settleWhy} onClick={() => run(() => checkOutGuest(r.id, null, null, outExtra))}><Ic n="checkout" />Yes, check out</button>
                  <button type="button" style={btnG} onClick={() => setMode('')}><Ic n="back" />No, keep staying</button>
                </div>
              </div>)}

            {mode === 'undoout' && (
              <div>
                <p style={{ margin: 0, fontSize: 15 }}>{r.guest_name} goes back into {roomLabel(r.unit_number)} as checked in. The bill and payments stay as they are, and a refund request from this check-out is removed.</p>
                <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
                  <button type="button" style={disabled(btnP, busy)} disabled={busy} onClick={() => run(async () => { const x = await undoCheckOut(r.id); setLinkNote(x?.note || ''); window.dispatchEvent(new Event('opsra:refunds-changed')) })}><Ic n="back" />Undo check-out</button>
                  <button type="button" style={btnG} onClick={() => setMode('')}>Leave as it is</button>
                </div>
              </div>)}

            {mode === 'leaving' && (
              <div>
                <label style={lab} htmlFor="lv-d">When is the guest leaving?</label>
                <input id="lv-d" type="date" style={{ ...inp, maxWidth: 200 }} min={addDays(isoToday() > r.check_in ? isoToday() : r.check_in, 1)} value={leaving} onChange={(e) => setLeaving(e.target.value)} />
                <p style={{ margin: '10px 0 0', color: ds.gray, fontSize: 14 }}>It becomes an ordinary stay ending on that date, and the room can be booked again from then.</p>
                <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
                  <button type="button" style={disabled(btnP, busy || !leaving)} disabled={busy || !leaving} onClick={() => run(() => setLeavingDate(r.id, leaving))}><Ic n="save" />Set leaving date</button>
                  <button type="button" style={btnG} onClick={() => { setMode(''); setErr('') }}><Ic n="back" />Back</button>
                </div>
              </div>)}

            {mode === 'checkout' && (
              <div>
                <div role="alert" style={{ ...errBox, marginBottom: 10 }}>{owedNote}</div>
                {holds && !depBlocked && <div style={{ marginBottom: 10 }}><CautionSettle dep={dep} balanceKobo={balance} value={settle} onChange={setSettle} />
                  {settle.use_for_bill && <button type="button" style={{ ...disabled(btnP, busy || !!settleWhy), marginTop: 8 }} disabled={busy || !!settleWhy} onClick={() => run(() => checkOutGuest(r.id, null, null, outExtra))}><Ic n="checkout" />Pay from deposit and check out</button>}</div>}
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button type="button" style={btnP} onClick={() => { setModeRaw(''); ask('pay') }}><Ic n="pay" />Take payment</button>
                  <button type="button" style={btnG} onClick={() => setMode('')}><Ic n="back" />Back</button>
                </div>
                {canManage ? (
                  <div style={{ marginTop: 14, borderTop: `1px solid ${ds.border}`, paddingTop: 10 }}>
                    <label style={lab} htmlFor="co-r">Check out with money still owed: why?</label>
                    <input id="co-r" style={inp} maxLength={300} value={form.reason} onChange={(e) => set('reason', e.target.value)} placeholder="For example: company pays on invoice" />
                    <button type="button" style={{ ...disabled(btnDanger, busy || form.reason.trim().length < 3), marginTop: 8 }} disabled={busy || form.reason.trim().length < 3}
                      onClick={() => run(() => checkOutGuest(r.id, form.reason.trim(), null, outExtra))}><Ic n="checkout" />Check out anyway</button>
                  </div>) : <p style={{ margin: '10px 0 0', color: ds.gray, fontSize: 14 }}>Only a manager can check a guest out while money is owed.</p>}
              </div>)}

            {mode === 'holding' && (
              <>{holds && !depBlocked && <div style={{ marginBottom: 12 }}><CautionSettle dep={dep} balanceKobo={balance} value={settle} onChange={setSettle} /></div>}
              <CheckOutRefund reservation={r} busy={busy} run={run} canManage={canManage} caution={cautionOut} blocked={depBlocked || settleWhy}
                onReturnNow={() => { setModeRaw(''); ask('refund-out') }} onBack={() => setMode('')} /></>)}

            {mode === 'dates' && (
              <div>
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
                    {options && <RoomOptions data={options} busy={busy} withDates paidKobo={paid} phone={phone}
                      onMove={(unit_id, keep_price) => run(() => changeDates(r.id, { ...newDates(), unit_id, keep_price }), () => setTaken(null))} />}
                  </div>)}
              </div>)}

            {mode === 'addtime' && (
              <div>
                <label style={lab} htmlFor="at-h">How many more hours?</label>
                <select id="at-h" style={{ ...inp, maxWidth: 160 }} value={extra} onChange={(e) => setExtra(Number(e.target.value))}>{[1, 2, 3, 4, 5, 6].map((x) => <option key={x} value={x}>{x}</option>)}</select>
                <p style={{ margin: '10px 0 0', color: ds.gray, fontSize: 14 }}>{Number(r.stay_plan?.extra_hour_kobo) > 0 ? `${nairaShort(toNaira(r.stay_plan.extra_hour_kobo * extra))} will be added to the bill.` : 'Extra hours are charged at the price in the short-stay settings.'}</p>
                <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
                  <button type="button" style={disabled(btnP, busy)} disabled={busy} onClick={() => run(() => addShortStayTime(r.id, extra))}><Ic n="save" />Add time</button>
                  <button type="button" style={btnG} onClick={() => { setMode(''); setErr('') }}><Ic n="back" />Back</button>
                </div>
              </div>)}

            {mode === 'move' && (
              <div>
                                {!options && !err && <p style={{ margin: 0, color: ds.gray }}>Loading…</p>}
                {dueToLeave() && <p style={{ margin: '0 0 12px', padding: '10px 12px', borderRadius: 10, background: '#FFF7E6', color: '#5E3C00', fontSize: 14 }}>{r.check_out < isoToday()
                  ? <><b>Due out {niceDay(r.check_out)}.</b> Moving {r.guest_name} extends the stay to tomorrow.</>
                  : <><b>{r.guest_name} is due to leave.</b> To move them, tonight is added and priced at the new room’s rate.</>}</p>}
                {options && <RoomOptions data={options} busy={busy} paidKobo={paid} owingKobo={owing} addTonight={dueToLeave()} fromRoom={r.unit_number} phone={phone}
                  onMove={(unit_id, keep) => run(() => (dueToLeave() ? changeDates(r.id, { check_out: tomorrow(), unit_id }) : moveReservation(r.id, unit_id, keep)))} />}
              </div>)}

            {mode === 'cancel' && (
              <div>
                <label style={lab} htmlFor="cn-r">Why is it being cancelled? (required)</label>
                <input id="cn-r" style={inp} maxLength={500} value={form.reason} onChange={(e) => set('reason', e.target.value)} />
                <p style={{ margin: '10px 0 0', color: ds.gray, fontSize: 13.5 }}>The room becomes free straight away. Any money already paid stays on the bill; a manager can record a refund there.</p>
                <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
                  <button type="button" style={disabled(btnDanger, busy || form.reason.trim().length < 3)} disabled={busy || form.reason.trim().length < 3} onClick={() => run(() => cancelReservation(r.id, form.reason.trim()))}><Ic n="cancel" />Cancel this booking</button>
                  <button type="button" style={btnG} onClick={() => setMode('')}><Ic n="back" />Keep it</button>
                </div>
              </div>)}

            {mode === 'noshow' && (
              <div>
                <label style={lab} htmlFor="ns-r">Why is the guest a no-show? (required)</label>
                <input id="ns-r" style={inp} maxLength={500} value={form.reason} onChange={(e) => set('reason', e.target.value)} placeholder="For example: phone off, did not arrive" />
                <p style={{ margin: '10px 0 0', color: ds.gray, fontSize: 13.5 }}>The room becomes free straight away. Any money already paid stays on the bill.</p>
                <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
                  <button type="button" style={disabled(btnDanger, busy || form.reason.trim().length < 3)} disabled={busy || form.reason.trim().length < 3} onClick={() => run(() => markNoShow(r.id, form.reason.trim()))}><Ic n="noshow" />Mark as no-show</button>
                  <button type="button" style={btnG} onClick={() => setMode('')}><Ic n="back" />Keep it</button>
                </div>
              </div>)}

    </>)

  const live = r && ['confirmed', 'held', 'checked_in'].includes(r.status)
  const inHouse = r?.status === 'checked_in'
  const undoable = r?.status === 'checked_out' && canManage && Date.now() - new Date(r.checked_out_at || 0).getTime() < 86400000   // CHECKOUT-UNDO
  const title = { leaving: 'Set leaving date', confirmout: 'Check out?', undoout: 'Undo check-out?', checkin: 'Check in', checkout: 'Money still owed', holding: 'The hotel holds money', dates: inHouse ? 'Change departure' : 'Change dates', addtime: 'Add time', move: 'Move room', cancel: 'Cancel booking', noshow: 'Mark as no-show' }[mode]
  const stay = (style) => (undoable ? <button type="button" style={{ ...btnG, minHeight: 44, ...style }} onClick={() => setMode('undoout')}><Ic n="back" />Undo check-out</button> : live && canAct && (inHouse
    ? <button type="button" style={{ ...btnP, minHeight: 44, ...style }} disabled={busy} onClick={() => setMode('confirmout')}><Ic n="checkout" />Check out</button>
    : r.open_ended && r.long_stay?.approval === 'waiting' ? null : <button type="button" style={{ ...btnP, minHeight: 44, ...style }} onClick={() => setMode('checkin')}><Ic n="checkin" />Check in</button>))
  const bookingItems = r && canAct && live ? [
    r.open_ended ? { key: 'leaving', group: 'change', icon: 'dates', title: 'Set leaving date', sub: 'No end date yet', run: () => { setLeaving(''); setErr(''); setMode('leaving') } }
      : isHours(r) ? { key: 'addtime', group: 'change', icon: 'hold', title: 'Add time', sub: stayRange(r), run: () => { setExtra(1); setErr(''); setMode('addtime') } }
      : { key: 'dates', group: 'change', icon: 'dates', title: inHouse ? 'Change departure' : 'Change dates', sub: `Now ${niceDay(r.check_in)} to ${niceDay(r.check_out)}`, run: openDates },
    { key: 'move', group: 'change', icon: 'move', title: 'Move room', sub: `Now in ${r.unit_number} · ${r.type_name}`, run: openMove },
    ...(!inHouse ? [{ key: 'cancel', group: 'end', icon: 'cancel', title: 'Cancel booking', sub: 'The room becomes free', danger: true, run: () => setMode('cancel') }] : []),
    ...(!inHouse && r.check_in <= isoToday() ? [{ key: 'noshow', group: 'end', icon: 'noshow', title: 'No-show', sub: 'The guest did not arrive', danger: true, run: () => setMode('noshow') }] : []),
  ] : []

  const sub = r && (isHours(r) ? `${roomLabel(r.unit_number)}${phone ? '' : ` · ${r.type_name}`} · ${stayRange(r)}${phone ? '' : ` · ${hoursText(r)}`}` : phone ? `${roomLabel(r.unit_number)} · ${niceDay(r.check_in)} to ${niceDay(r.check_out)}` : `${roomLabel(r.unit_number)} · ${r.type_name} · ${niceDay(r.check_in)} to ${niceDay(r.check_out)} · ${r.nights} night${r.nights === 1 ? '' : 's'}`)
  const openSub = r?.open_ended && `${roomLabel(r.unit_number)}${phone ? '' : ` · ${r.type_name}`} · from ${niceDay(r.check_in)} · no end date`
  const badge = r && (isOverdue(r) ? OVERDUE_LOOK : { checked_in: ['#DDF3E6', '#136B3A'], cancelled: ['#FCEEEC', '#9B1C1C'], no_show: ['#FCEEEC', '#9B1C1C'], checked_out: ['#EEF0F4', '#5B6270'] }[r.status] || ['#E7EEFD', '#1F4FB0'])
  const pill = (key, label) => <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)}
    style={{ flex: 1, minHeight: 44, background: 'none', border: 0, borderBottom: `3px solid ${tab === key ? ds.teal : 'transparent'}`, color: tab === key ? ds.dark : ds.gray, fontWeight: 700, fontSize: 14, fontFamily: 'inherit', cursor: 'pointer' }}>{label}</button>

  // The header, the scrolling middle and (on phones) the buttons at the bottom. parts: what the bill hands over.
  const screen = (parts) => {
    const changes = r ? [...bookingItems.filter((x) => x.group === 'change'), ...(parts?.menu || [])] : []
    const ends = bookingItems.filter((x) => x.group === 'end')
    const items = phone ? [...changes, ...ends] : ends      // wide screens show the changes as buttons of their own
    const moreBtn = items.length > 0 && (
      <button type="button" aria-haspopup="dialog" aria-expanded={more} aria-label={phone ? 'More actions' : undefined} style={{ ...btnG, minHeight: 44, minWidth: phone ? 52 : 0 }} onClick={() => setMore((v) => !v)}>
        {phone ? <MoreHorizontal size={20} aria-hidden="true" /> : <>More<ChevronDown size={16} aria-hidden="true" /></>}</button>)
    const menu = more && <MoreMenu items={items} phone={phone} name={r.guest_name} onClose={() => setMore(false)} />
    const bar = r && phone && (parts?.pay || parts?.ret || (live && canAct) || undoable || moreBtn)
    const big = { minHeight: 54, padding: '0 24px', fontSize: 17, fontWeight: 800, whiteSpace: 'nowrap' }
    // Check in or out is the solid button unless there is money to take first
    const stayBtn = stay({ ...big, ...(parts?.pay ? { background: '#fff', color: ds.tealDark, border: `2px solid ${ds.teal}` } : {}) })
    const actionBar = r && !phone && (parts?.pay || parts?.ret || stayBtn || changes.length > 0 || moreBtn) && (
      <div role="group" aria-label="Booking actions" style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', padding: '14px 16px', borderTop: `1px solid ${ds.border}` }}>
        {parts?.pay}{parts?.ret}{stayBtn}
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginLeft: 'auto' }}>
          {changes.map((x) => <button key={x.key} type="button" style={{ ...btnG, minHeight: 48, whiteSpace: 'nowrap', color: ds.dark }} onClick={x.run}><Ic n={x.icon} size={18} />{x.title}</button>)}
          {moreBtn && <div style={{ position: 'relative' }}>{moreBtn}{menu}</div>}
        </div>
      </div>)
    return (
      <div role="dialog" aria-modal="true" aria-label="Booking" tabIndex={-1} ref={shell} onKeyDown={(e) => { if (e.key === 'Escape') onClose() }}
        style={{ position: 'fixed', inset: 0, zIndex: ds.z.modal, background: '#F6F7FA', display: 'flex', flexDirection: 'column', fontFamily: ds.fontDm, color: ds.dark, outline: 'none' }}>
        <header style={{ flex: 'none', background: '#fff', borderBottom: `1px solid ${ds.border}`, padding: phone ? '10px 12px' : '14px 28px', paddingTop: `calc(${phone ? 10 : 14}px + env(safe-area-inset-top, 0px))`, display: 'flex', alignItems: 'center', gap: phone ? 10 : 14, flexWrap: 'wrap' }}>
          <button type="button" style={{ ...btnG, minHeight: 44, minWidth: 44, ...(phone ? { padding: 0 } : {}) }} aria-label="Back" onClick={onClose}><ArrowLeft size={18} aria-hidden="true" />{!phone && 'Back'}</button>
          <div style={{ flex: '1 1 200px', minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <h1 style={{ margin: 0, fontSize: phone ? 19 : 23, color: ds.dark }}>{r ? r.guest_name : 'Booking'}</h1>
              {r && <span style={{ background: badge[0], color: badge[1], borderRadius: 999, padding: '3px 10px', fontSize: 12.5, fontWeight: 700 }}>{statusText(r, STATUS[r.status] || r.status)}</span>}
            </div>
            {sub && <div style={{ color: ds.gray, fontSize: phone ? 13 : 14, marginTop: 2 }}>{openSub || sub}</div>}
          </div>
        </header>
        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
          <div style={{ maxWidth: 1240, margin: '0 auto', boxSizing: 'border-box', padding: phone ? 12 : 24, display: 'grid', gap: phone ? 12 : 16 }}>
            {err && !mode && <div style={{ ...errBox, marginBottom: 0 }} role="alert">{err}</div>}
            {linkNote && !err && <div role="status" style={{ background: '#FFF6E0', color: '#8A5A00', border: '1px solid #F0D58A', borderRadius: 10, padding: '10px 12px', fontSize: 14, fontWeight: 600 }}>{linkNote}</div>}
            {!r && !err && <div style={{ color: ds.gray }}><Loading icon="hotel" text="Getting this reservation…" /></div>}
            {r && parts && (<>
              {phone ? parts.summary : <section style={{ ...card, padding: 0 }}>{parts.summary}{actionBar}</section>}
              {parts.notices}
              {canAct && <NextNight r={r} canManage={canManage} phone={phone} onChanged={() => { load(); setMoneyTick((n) => n + 1); setDepTick((n) => n + 1); setCounted((n) => n + 1); onChanged() }} />}
              {r.long_stay && <LongStayPanel r={r} info={long} canAct={canAct} canManage={canManage} onPay={() => ask('pay')} onCharge={() => ask('charge')}
                onLeaving={() => { setLeaving(''); setErr(''); setMode('leaving') }} onChanged={() => { load(); onChanged() }} />}
              {r && canAct && inHouse && <MinibarAsk key={r.unit_id} reservationId={r.id} onAnswered={onCounted} />}
              {r && <DepositPanel dep={dep} propertyId={r.property_id} canAct={canAct} canManage={canManage} inHouse={inHouse} onChanged={() => { setDepTick((n) => n + 1); setCounted((n) => n + 1) }} />}
              {r && canAct && (inHouse || r.status === 'confirmed') && <RoomPinCard r={r} phone={phone} onChanged={() => { load(); onChanged() }} />}
              {wide ? (
                <div style={{ display: 'flex', gap: 16, alignItems: 'flex-start' }}>
                  <div style={{ flex: 1, minWidth: 0 }}>{parts.table}</div>
                  <div style={{ width: 'clamp(300px, 32%, 380px)', flex: 'none', display: 'grid', gap: 14 }}>
                    <GuestCard r={r} onOpenGroup={onOpenGroup} onRebook={canAct ? onRebook : undefined} /><StayCard r={r} /><HistoryCard events={r.events} />
                  </div>
                </div>
              ) : (<>
                <div role="tablist" aria-label="Booking sections" style={{ display: 'flex', borderBottom: `1px solid ${ds.border}` }}>{pill('bill', 'Statement')}{pill('guest', 'Guest and history')}</div>
                {tab === 'bill' ? parts.table : <><GuestCard r={r} onOpenGroup={onOpenGroup} onRebook={canAct ? onRebook : undefined} /><StayCard r={r} /><HistoryCard events={r.events} /></>}
              </>)}
            </>)}
          </div>
        </div>
        {bar && (
          <div style={{ flex: 'none', background: '#fff', borderTop: `1px solid ${ds.border}`, padding: '10px 12px', paddingBottom: 'calc(10px + env(safe-area-inset-bottom, 0px))', display: 'flex', gap: 8 }}>
            {parts?.pay || parts?.advance}{parts?.ret}{stay({ flex: 1 })}{moreBtn}
          </div>)}
        {phone && menu}
        {mode && r && <Dialog title={title} subtitle={r.guest_name} phone={phone} width={mode === 'move' || mode === 'dates' ? 640 : 520} onClose={closeForm}>{forms}</Dialog>}
        {parts?.dialog}
      </div>)
  }

  return createPortal(r ? (
    <ReservationBill reservation={r} version={`${r.check_in}-${r.check_out}-${r.end_at || ''}-${r.status}-${r.unit_id}-${r.total_kobo}-${counted}`} request={request} phone={phone}
      canAct={canAct} canManage={canManage} dep={dep} onChanged={() => { load(); setMoneyTick((n) => n + 1); setDepTick((n) => n + 1); onChanged() }} onOpenForm={() => setModeRaw('')}>
      {screen}
    </ReservationBill>) : screen(null), document.body)
}

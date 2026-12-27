/**
 * frontend/src/modules/hospitality/BookingForm.jsx
 * BOOKING-FLOW-2 — the guided New booking: one question per screen, in this order
 *   1 Dates  2 One room or several  3 Choose each room (type, then the actual room number)  4 Guests  5 Payment  6 Review and save.
 * The receptionist always sees where they are (progress bar), what to do (the blue header on each screen), what comes next
 * (the Next button names it) and why it is greyed out (a line above it). A summary stays in view (a side panel on desktop,
 * the total beside the Next button on phones). One call saves everything; the booking is kept even if a payment fails or a
 * discount needs a manager. The screens live in BookingSteps.jsx.
 * onBooked(result) gets { group, reservations, discount, payment, not_checked_in, totals }.
 */
import { roomLabel } from './roomName'
import { dueFor, wayIssue, wayBody, EMPTY_WAY } from './cautionLogic'   // CAUTION-1
import { getCautionRules } from '../../services/hospitality.service'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { card, errBox, nairaShort } from '../inventory/stockUi'
import {
  getAvailability, createBooking, getBookingOptions, getPaymentAccounts, hospError, hospErrorField, toNaira, toKobo, isoToday, addDays, niceDay,
} from '../../services/hospitality.service'
import { Stepper, PhoneProgress } from './bookingFlowUi'
import { contactProblem } from './payLinks'
import { StepDates, StepWho, StepRooms, StepGuests, StepPayment, StepReview } from './BookingSteps'

const money = (kobo) => nairaShort(toNaira(kobo))
const nightsBetween = (a, b) => Math.round((new Date(`${b}T00:00:00`) - new Date(`${a}T00:00:00`)) / 86400000)
const validContact = (c) => { const v = String(c || '').trim(); return v.includes('@') ? /^\S+@\S+\.\S+$/.test(v) : v.replace(/\D/g, '').length >= 7 }
const whenText = (d) => d.toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

/** Share `amount` over `weights` so the parts add up exactly (the same rule as the server). */
export function splitKobo(amount, weights) {
  const total = weights.reduce((s, w) => s + w, 0)
  if (amount <= 0 || total <= 0) return weights.map(() => 0)
  const base = weights.map((w) => Math.floor(amount * w / total))
  let left = amount - base.reduce((s, x) => s + x, 0)
  const order = weights.map((w, i) => i).sort((a, b) => weights[b] - weights[a] || a - b)
  for (let i = 0; left > 0 && order.length; i += 1, left -= 1) base[order[i % order.length]] += 1
  return base
}

export default function BookingForm({ property, prefill, onBooked }) {
  const today = isoToday()
  const mobile = useIsMobile()
  const nextId = useRef(1)
  const mkSlot = () => ({ id: nextId.current++, typeId: null, unitId: null, guest_name: '', contact: '', adults: 1, children: 0 })
  const old = prefill?.guest                                 // REBOOK-1: a returning guest, already filled in
  const [step, setStep] = useState(prefill?.unit ? 2 : 0)
  const [ci, setCi] = useState(prefill?.check_in || today)
  const [co, setCo] = useState(prefill?.check_out || addDays(prefill?.check_in || today, 1))
  const [av, setAv] = useState(null)
  const [mode, setModeState] = useState('one')            // one | many
  const [count, setCountState] = useState(2)
  const [slots, setSlots] = useState(() => [{ ...mkSlot(), adults: old?.adults || 1, children: old?.children || 0 }])    // one per room: { id, typeId, unitId, guest_name, contact, adults, children }
  const [openSlot, setOpenSlot] = useState(null)
  const [guest, setGuest] = useState({ guest_name: old?.guest_name || '', guest_phone: old?.guest_phone || '', guest_email: old?.guest_email || '', company: '', notes: '', source: 'walk_in', check_in_now: null, id_type: old?.id_type || '', id_number: old?.id_number || '' })
  const [opts, setOpts] = useState({ discount_limit_pct: 0, is_manager: false })
  const [accts, setAccts] = useState([])
  const [disc, setDisc] = useState({ on: false, kind: 'percent', value: '', reason: '' })
  const [payMode, setPayModeState] = useState('booker')   // booker | rest | guests (several rooms only)
  const [pay, setPay] = useState({ kind: 'full', other: '', method: '', account: '', reference: '' })   // PAY-CHOICE-1: no method pre-selected
  const [payTouched, setPayTouched] = useState(false)
  const [hold, setHold] = useState({ kind: 'hours', hours: 24, at: '' })
  const [via, setVia] = useState('whatsapp')
  const [payNote, setPayNote] = useState('')                // says what changed when the payment choice is switched away from 'each guest pays'
  const [cleared, setCleared] = useState(false)           // the dates changed after rooms were chosen, so those rooms were cleared
  const [arriveBy, setArriveBy] = useState('')            // BOOKING-FLOW-2c: optional time the guest promised to arrive by (HH:MM, on the check-in day)
  const [payNow, setPayNow] = useState(null)              // guests pay: the room (0-based) the booker pays for now
  const [err, setErr] = useState('')
  const [field, setField] = useState('')
  const [busy, setBusy] = useState(false)
  const wantUnit = useRef(prefill?.unit || null)          // a room clicked on the calendar: pick it once rooms have loaded
  const topRef = useRef(null)
  const nights = ci && co && co > ci ? nightsBetween(ci, co) : 1

  const load = useCallback((keepErr = false) => {
    if (!ci || !co || co <= ci) { setAv(null); return }
    if (!keepErr) setErr('')
    getAvailability(property.id, ci, co).then(setAv).catch((e) => { setAv(null); setErr(hospError(e)) })
  }, [property.id, ci, co])
  useEffect(() => { load() }, [load])
  useEffect(() => {
    getBookingOptions(property.id).then(setOpts).catch(() => {})
    getPaymentAccounts(property.id, true).then(setAccts).catch(() => setAccts([]))
  }, [property.id])

  useEffect(() => {
    if (!av || !wantUnit.current) return
    const u = wantUnit.current
    wantUnit.current = null
    const t = av.types.find((x) => String(x.unit_type_id) === String(u.unit_type_id))
    if (t && t.units.some((x) => x.id === u.id)) setSlots((ps) => ps.map((p, i) => (i === 0 ? { ...p, typeId: t.unit_type_id, unitId: u.id } : p)))
  }, [av])

  // ---- rooms
  const typeOf = (s) => av?.types.find((t) => t.unit_type_id === s.typeId)
  const unitOf = (s) => typeOf(s)?.units.find((u) => u.id === s.unitId)
  const rooms = slots.map((s) => ({ s, t: typeOf(s), u: unitOf(s) })).filter((x) => x.t && x.u)
  const taken = (id) => new Set(slots.filter((s) => s.id !== id && s.unitId).map((s) => s.unitId))
  const setSlot = (id, patch) => setSlots((ps) => ps.map((p) => (p.id === id ? { ...p, ...patch } : p)))
  const setG = (k, v) => setGuest((g) => ({ ...g, [k]: v }))
  const setType = (id, typeId) => setSlot(id, { typeId, unitId: null })
  const afterPick = (list) => { const n = list.find((s) => !(s.typeId && s.unitId)); setOpenSlot(n ? n.id : null) }
  const pickUnit = (id, unitId) => { const list = slots.map((s) => (s.id === id ? { ...s, unitId } : s)); setSlots(list); afterPick(list) }
  const suggest = (id) => {
    const s = slots.find((x) => x.id === id), t = s && typeOf(s)
    if (!t) return
    const free = t.units.filter((u) => !taken(id).has(u.id))
    const pick = free.find((u) => u.state === 'ready') || free[0]
    if (pick) pickUnit(id, pick.id)
  }
  const setDates = (a, b) => { if (slots.some((s) => s.unitId)) setCleared(true); setCi(a); setCo(b); setSlots((ps) => ps.map((s) => ({ ...s, typeId: null, unitId: null }))); setOpenSlot(null) }
  const setMode = (m) => {
    setModeState(m)
    setSlots((ps) => (m === 'one' ? ps.slice(0, 1) : [...ps, ...Array.from({ length: Math.max(0, count - ps.length) }, mkSlot)]))
    if (m === 'one') { setPayModeState('booker'); setPayNow(null) }
  }
  const setCount = (n) => { setCountState(n); setSlots((ps) => (n > ps.length ? [...ps, ...Array.from({ length: n - ps.length }, mkSlot)] : ps.slice(0, n))); setPayNow(null) }
  const sameNames = () => setSlots((ps) => ps.map((s) => ({ ...s, guest_name: '' })))
  const setPayMode = (m) => {
    if (payMode === 'guests' && m !== 'guests') setPayNote(`Each guest no longer pays their own room. The rooms are not held and no payment details will be sent.${payNow !== null ? ' The room you chose to pay now was cleared too.' : ''}`)
    else setPayNote('')
    setPayModeState(m); if (m !== 'guests') setPayNow(null); if (m === 'rest') { setPayTouched(true); setPay((x) => ({ ...x, kind: 'deposit' })) } }
  const setPayKind = (k) => { setPayTouched(true); setPay((x) => ({ ...x, kind: k })) }

  useEffect(() => {                                        // on the rooms screen, always have the next unfinished room open
    if (step !== 2) return
    if (openSlot !== null && slots.some((s) => s.id === openSlot)) return
    const n = slots.find((s) => !(typeOf(s) && unitOf(s)))
    if (n) setOpenSlot(n.id)
  }, [step, slots, av]) // eslint-disable-line react-hooks/exhaustive-deps

  const many = mode === 'many'
  const eff = many ? payMode : 'booker'
  const guestsPay = eff === 'guests'
  const tooMany = (x) => x.s.adults + x.s.children > Number(x.t.max_guests || 0)
  const anyTooMany = rooms.some(tooMany)
  const canCheckInNow = ci === today && !guestsPay && rooms.length > 0 && rooms.some((x) => x.u.state === 'ready')
  const checkNow = !!(guest.check_in_now && canCheckInNow)
  const mustSay = canCheckInNow && guest.check_in_now === null     // CHECKIN-ASK-1: nobody books for today without saying if the guest is here
  const named = !!guest.guest_name.trim()
  const bookerHasContact = validContact(guest.guest_phone) || validContact(guest.guest_email)
  const contactOk = (s) => !contactProblem(s.contact) && (validContact(s.contact) || bookerHasContact)
  const badContact = slots.findIndex((x) => contactProblem(x.contact))      // a typed phone or email that cannot work

  // ---- money
  const total = rooms.reduce((s, x) => s + Number(x.t.total_kobo || 0), 0)
  // CAUTION-1: the refundable damage deposit, taken apart from the room payment
  const [cdRules, setCdRules] = useState(null)
  const [cdWay, setCdWay] = useState(EMPTY_WAY)
  const [cdNow, setCdNow] = useState(false)
  useEffect(() => { getCautionRules(property.id).then(setCdRules).catch(() => setCdRules(null)) }, [property.id])
  const depositDue = rooms.reduce((s, x) => s + Number(x.t.deposit_due_kobo || 0), 0)
  const limit = Number(opts.discount_limit_pct || 0)
  const dv = Number(disc.value)
  const discKobo = !disc.on || !(dv > 0) ? 0 : (disc.kind === 'percent' ? Math.round(total * dv / 100) : toKobo(dv))
  const discOk = disc.on && discKobo > 0 && discKobo <= total && disc.reason.trim().length >= 3 && (disc.kind !== 'percent' || dv <= 100)
  const allowed = Math.floor(total * limit / 100)
  const needsApproval = discOk && !opts.is_manager && discKobo > allowed
  const appliedNow = discOk && !needsApproval ? discKobo : 0
  const effective = total - appliedNow
  const shares = splitKobo(effective, rooms.map((x) => Number(x.t.total_kobo || 0)))
  let payKind = pay.kind === 'deposit' && depositDue <= 0 ? 'later' : pay.kind
  if (eff === 'rest' && (payKind === 'full' || payKind === 'later')) payKind = depositDue > 0 ? 'deposit' : 'other'
  const payKobo = guestsPay ? (payNow !== null ? (shares[payNow] || 0) : 0)
    : payKind === 'deposit' ? Math.min(depositDue, effective) : payKind === 'full' ? effective : payKind === 'other' ? toKobo(pay.other) : 0
  const takingMoney = guestsPay ? payNow !== null : payKind !== 'later'
  const canAdvance = !guestsPay && rooms.length > 0                         // LEDGER-3a/4: more than the price is an advance
  const extraKobo = canAdvance && payKind === 'other' ? Math.max(0, payKobo - effective) : 0
  const bankAccts = accts.filter((a) => a.kind === 'bank')
  const [payTo, setPayTo] = useState('')                       // guests pay: the bank account the guests are told to pay into
  const guestAcct = bankAccts.length === 1 ? bankAccts[0].id : payTo
  const acctKind = pay.method === 'pos' ? 'pos' : pay.method === 'bank_transfer' ? 'bank' : null
  const acctOpts = acctKind ? accts.filter((a) => a.kind === acctKind) : []
  const acctId = acctOpts.length === 1 ? acctOpts[0].id : pay.account
  const discIssue = disc.on && !discOk ? 'Finish the discount or switch it off' : ''
  const cdTotal = rooms.reduce((s, x) => s + dueFor(cdRules, x.s.typeId), 0)
  const cdTake = cdTotal > 0 && (checkNow || cdNow)
  const [cdSep, setCdSep] = useState(false)                 // CAUTION-2: deposit paid a different way from the room
  const cdShared = cdTake && !cdSep && !guestsPay
  const cdUsed = cdShared ? { method: pay.method, account: acctId || '', reference: pay.reference } : cdWay
  const cdIssue = !cdTake ? '' : !cdShared ? wayIssue(cdWay, accts) : !pay.method ? 'Choose how the guest is paying' : acctOpts.length && !acctId ? (acctKind === 'pos' ? 'Choose the POS terminal' : 'Choose the bank account') : ''
  const holdAt = hold.kind === 'at' && hold.at ? new Date(hold.at) : null
  const holdDate = hold.kind === 'hours' ? new Date(Date.now() + hold.hours * 3600000) : holdAt
  const holdText = holdDate && !Number.isNaN(holdDate.getTime()) ? whenText(holdDate) : 'Pick a time'
  const holdIssue = !guestsPay ? '' : !holdDate || Number.isNaN(holdDate.getTime()) ? 'Choose when the rooms are held until'
    : holdDate.getTime() < Date.now() + 3600000 ? 'Hold the rooms for at least 1 hour' : holdDate.getTime() > Date.now() + 30 * 86400000 ? 'A hold can last up to 30 days' : ''
  const needContact = guestsPay ? rooms.findIndex((x, i) => i !== payNow && !contactOk(x.s)) : -1
  const payIssue = guestsPay
    ? (holdIssue || (needContact >= 0 ? `Room ${rooms[needContact].u.number} needs a phone or email to send the details` : '') || (takingMoney && !pay.method ? 'Choose how the guest is paying' : '') || (takingMoney && acctOpts.length && !acctId ? (acctKind === 'pos' ? 'Choose the POS terminal' : 'Choose the bank account') : ''))
    : !takingMoney ? '' : payKobo <= 0 ? 'Enter the amount the guest is paying' : payKobo > effective && !extraKobo ? 'That is more than the guest owes' : !pay.method ? 'Choose how the guest is paying' : acctOpts.length && !acctId ? (acctKind === 'pos' ? 'Choose the POS terminal' : 'Choose the bank account') : ''

  useEffect(() => { if (!payTouched && depositDue > 0 && pay.kind === 'full') setPay((x) => ({ ...x, kind: 'deposit' })) }, [depositDue]) // eslint-disable-line react-hooks/exhaustive-deps

  // ---- what the Next button needs on each screen
  const free = av ? av.types.reduce((s, t) => s + t.units.length, 0) : 0
  const incomplete = slots.findIndex((s) => !(typeOf(s) && unitOf(s)))
  const canNext = [
    !!av && free > 0 && co > ci,
    true,
    rooms.length === slots.length && slots.length > 0,
    named && !anyTooMany && badContact < 0 && !mustSay,
    !discIssue && !payIssue && !cdIssue,
    true,
  ]
  const why = [
    !av ? 'Checking which rooms are free' : free === 0 ? 'No rooms are free on these dates. Try other dates' : '',
    '',
    incomplete >= 0 ? (slots.length > 1 ? `Room ${incomplete + 1} still needs a room type and number.` : 'Choose a room type and a room number.') : '',
    !named ? 'Add the booker’s name to continue.' : anyTooMany ? 'A room has more guests than it sleeps.' : badContact >= 0 ? `Room ${badContact + 1}: ${contactProblem(slots[badContact].contact)}` : mustSay ? 'Say whether the guest is here now.' : '',
    discIssue || payIssue || cdIssue,
    '',
  ]
  canNext[5] = canNext.slice(0, 5).every(Boolean) && !busy

  const next = () => { if (step < 5 && canNext[step]) { setStep(step + 1); setErr('') } }
  const back = () => { if (step > 0) { setStep(step - 1); setErr('') } }
  const go = (i) => { if (i <= step) { setStep(i); setErr('') } }
  useEffect(() => { if (topRef.current) topRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' }) }, [step])

  // CAUTION-1: what the desk collects now is the room payment plus the deposit
  const takeNow = payKobo + (cdTake ? cdTotal : 0)
  const takeText = takeNow > 0 ? ` and take ${money(takeNow)}` : ''
  const saveLabel = busy ? 'Saving…' : checkNow ? `Book and check in${takeText}` : guestsPay ? `Save, hold the rooms${takeText}` : `Confirm booking${takeText}`

  const submit = async () => {
    if (!canNext[5]) return
    setBusy(true); setErr(''); setField('')
    try {
      const payment = guestsPay
        ? { kind: 'guests', ...(hold.kind === 'hours' ? { hold_hours: hold.hours } : { hold_until: holdDate.toISOString() }), send_via: via, ...(guestAcct ? { guests_account_id: guestAcct } : {}),
          ...(payNow !== null ? { pay_now_room: payNow, method: pay.method, reference: pay.reference.trim() || null, payment_account_id: acctId || null } : {}) }
        : payKind === 'later' ? { kind: 'later' }
          : { kind: payKind, ...(payKind === 'other' ? { amount_kobo: payKobo } : {}), method: pay.method, reference: pay.reference.trim() || null, payment_account_id: acctId || null }
      const r = await createBooking(property.id, {
        check_in: ci, check_out: co,
        rooms: rooms.map(({ s }) => ({ unit_type_id: s.typeId, unit_id: s.unitId, guest_name: s.guest_name.trim() || null, guest_contact: s.contact.trim() || null, adults: s.adults, children: s.children })),
        guest_name: guest.guest_name.trim(), guest_phone: guest.guest_phone.trim() || null, guest_email: guest.guest_email.trim() || null,
        company: many ? (guest.company.trim() || null) : null,
        notes: guest.notes.trim() || null, source: guest.source, check_in_now: checkNow,
        id_type: guest.id_type.trim() || null, id_number: guest.id_number.trim() || null,
        ...(disc.on ? { discount: { ...(disc.kind === 'percent' ? { percent: dv } : { amount_kobo: toKobo(dv) }), reason: disc.reason.trim() } } : {}),
        ...(arriveBy && !guestsPay && !checkNow ? { arrive_by: new Date(`${ci}T${arriveBy}:00`).toISOString() } : {}),
        payment,
        ...(cdTake ? { caution: wayBody(cdUsed, accts) } : {}),
      })
      onBooked(r)
    } catch (e) { setErr(!e?.response ? 'No connection to Opsra. The booking may not have been saved. Check Today before you try again.' : (e.response.status >= 500 && !e.response.data?.error && !e.response.data?.detail) ? 'Opsra had a problem and the booking may not have been saved. Check Today before you try again. If it keeps happening, tell support.' : hospError(e, 'Could not save the booking.')); setField(hospErrorField(e) || ''); load(true); window.scrollTo({ top: 0, behavior: 'smooth' }) } finally { setBusy(false) }
  }

  const totalText = rooms.length ? `${money(effective)} · ${rooms.length} room${rooms.length === 1 ? '' : 's'} · ${nights} night${nights === 1 ? '' : 's'}` : `${nights} night${nights === 1 ? '' : 's'}`
  const stepValues = [
    `${niceDay(ci)} · ${nights} night${nights === 1 ? '' : 's'}`,
    many ? `${count} rooms` : 'One room',
    rooms.map((x) => x.u.number).join(', '),
    guest.guest_name.trim() ? `${guest.guest_name.trim()}${many ? ` + ${rooms.length} rooms` : ''}` : '',
    guestsPay ? 'Guests pay own' : payKobo > 0 ? `Paying ${money(payKobo)}` : 'Pay later',
    '',
  ]

  const b = {
    accts,
    cd: { total: cdTotal, take: cdTake, now: cdNow, setNow: setCdNow, way: cdWay, setWay: setCdWay, sep: cdSep, setSep: setCdSep, used: cdUsed },
    today, ci, co, nights, av, err, step, mobile, totalText, setDates, mode, setMode, count, setCount, guest, setG, field,
    slots, setSlot, rooms, typeOf, unitOf, taken, setType, pickUnit, suggest, openSlot, setOpenSlot, sameNames, tooMany, canCheckInNow, checkNow,
    bookerHasContact, contactOk, opts, limit, allowed, disc, setDisc, discOk, discKobo, needsApproval, appliedNow, total, effective, depositDue,
    bankAccts, payTo, setPayTo, guestAcct, cleared, payNote, arriveBy, setArriveBy, payMode: eff, setPayMode, payKind, setPayKind, pay, setPay, payKobo, canAdvance, extraKobo, advanceRoom: (rooms.find((x) => !x.s.guest_name.trim() || x.s.guest_name.trim() === guest.guest_name.trim()) || rooms[0])?.u.number, acctKind, acctOpts, hold, setHold, holdText, via, setVia, payNow, setPayNow, shares,
    canNext, why, next, back, go, busy, saveLabel, submit,
  }

  const summary = (
    <aside style={{ ...card, display: 'grid', gap: 12 }} aria-label="Booking summary">
      <div><h2 style={{ margin: 0, fontSize: 17, color: ds.dark }}>Your booking</h2>
        <div style={{ color: ds.gray, fontSize: 14 }}>{niceDay(ci)} → {niceDay(co)} · {nights} night{nights === 1 ? '' : 's'}</div></div>
      {rooms.length ? (
        <>
          <div style={{ display: 'grid', gap: 8, borderTop: `1px solid ${ds.border}`, borderBottom: `1px solid ${ds.border}`, padding: '12px 0' }}>
            {rooms.map(({ s, t, u }) => (
              <div key={s.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                <div><div style={{ fontWeight: 600, color: ds.dark }}>{roomLabel(u.number)} · {t.name}</div>
                  <div style={{ color: ds.gray, fontSize: 14 }}>{u.state === 'ready' ? 'Ready now' : 'Not ready yet'}</div></div>
                <div style={{ fontWeight: 600, color: ds.dark }}>{money(t.total_kobo)}</div>
              </div>))}
          </div>
          {appliedNow > 0 && <div style={{ display: 'flex', justifyContent: 'space-between' }}><span style={{ color: ds.gray }}>Discount</span><strong style={{ color: '#1E7A46' }}>−{money(appliedNow)}</strong></div>}
          {needsApproval && <div style={{ padding: '10px 12px', borderRadius: 10, fontSize: 14, background: '#FFF7E0', border: '1px solid #F0D78A', color: '#7A5300' }}>Discount of {money(discKobo)} waits for a manager.</div>}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}><span style={{ color: ds.gray }}>Total</span><strong style={{ fontSize: 20, color: ds.dark }}>{money(effective)}</strong></div>
          {step >= 4 && payKobo > 0 && <div style={{ display: 'flex', justifyContent: 'space-between' }}><span style={{ color: ds.gray }}>Paying now</span><strong style={{ color: ds.dark }}>{money(payKobo)}</strong></div>}
          {step >= 4 && cdTotal > 0 && <div style={{ display: 'flex', justifyContent: 'space-between' }}><span style={{ color: ds.gray }}>Caution deposit{cdTake ? '' : ' (at check-in)'}</span><strong style={{ color: ds.dark }}>{money(cdTotal)}</strong></div>}
          {step >= 4 && cdTake && <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', borderTop: `1px solid ${ds.border}`, paddingTop: 8 }}><span style={{ fontWeight: 700, color: ds.dark }}>To collect now</span><strong style={{ fontSize: 20, color: ds.dark }}>{money(takeNow)}</strong></div>}
          {step >= 4 && <div style={{ display: 'flex', justifyContent: 'space-between' }}><span style={{ color: ds.gray }}>{guestsPay ? 'To be paid by guests' : 'Left to pay'}</span><strong style={{ color: ds.dark }}>{money(Math.max(0, effective - payKobo))}</strong></div>}
          {step >= 4 && extraKobo > 0 && <div style={{ display: 'flex', justifyContent: 'space-between' }}><span style={{ color: ds.gray }}>Extra to spend</span><strong style={{ color: '#136B3A' }}>{money(extraKobo)}</strong></div>}
          {step >= 4 && guestsPay && <div style={{ display: 'flex', justifyContent: 'space-between' }}><span style={{ color: ds.gray }}>Held until</span><strong style={{ color: ds.dark }}>{holdText}</strong></div>}
        </>) : <div style={{ color: ds.gray, fontSize: 14, borderTop: `1px solid ${ds.border}`, paddingTop: 12 }}>Rooms you choose will appear here.</div>}
      <div style={{ color: ds.gray, fontSize: 13.5, background: ds.light, borderRadius: 10, padding: '10px 12px' }}>Nothing is saved until the last step.</div>
    </aside>)

  const screens = [StepDates, StepWho, StepRooms, StepGuests, StepPayment, StepReview]
  const Screen = screens[step]
  return (
    <div ref={topRef} style={{ display: 'grid', gap: 18, scrollMarginTop: 12 }}>
      {mobile ? <PhoneProgress step={step} /> : <Stepper step={step} onGo={go} values={stepValues} />}
      {err && <div style={{ ...errBox, marginBottom: 0 }} role="alert">{err}</div>}
      <div style={{ display: 'grid', gridTemplateColumns: mobile ? 'minmax(0, 1fr)' : 'minmax(0, 1fr) 340px', gap: 20, alignItems: 'start' }}>
        <div style={{ minWidth: 0 }}><Screen b={b} /></div>
        {!mobile && <div style={{ position: 'sticky', top: 16 }}>{summary}</div>}
      </div>
    </div>
  )
}

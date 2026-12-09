/**
 * frontend/src/modules/hospitality/BookingForm.jsx
 * BOOKING-FLOW-1 (stages A–D) — a walk-in, phone or staff booking as numbered steps on one page:
 * 1 Stay, 2 Rooms (one or several), 3 Guest, 4 Discount and payment. A summary stays in view (a side panel on
 * desktop, a bottom bar on phones). One call saves everything; the booking is kept even if the payment fails or a
 * discount needs a manager. onBooked(result) gets { group, reservations, discount, payment, not_checked_in, totals }.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Minus, Plus, X } from 'lucide-react'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { card, lab, inp, btnP, btnG, disabled, errBox, nairaShort } from '../inventory/stockUi'
import {
  getAvailability, createBooking, getBookingOptions, getPaymentAccounts, hospError, hospErrorField, toNaira, toKobo, isoToday, addDays, niceDay,
} from '../../services/hospitality.service'

const grid = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12, alignItems: 'start' }
const timeOf = (iso) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
const money = (kobo) => nairaShort(toNaira(kobo))
const nightsBetween = (a, b) => Math.round((new Date(`${b}T00:00:00`) - new Date(`${a}T00:00:00`)) / 86400000)
const MAX_NIGHTS = 90
const MAX_ROOMS = 10
const SOURCES = [['walk_in', 'Walk-in'], ['phone', 'Phone or WhatsApp'], ['staff', 'Other']]
const METHODS = [['cash', 'Cash'], ['pos', 'POS'], ['bank_transfer', 'Bank transfer'], ['ussd', 'USSD'], ['other', 'Other']]

function Step({ n, title, hint, children }) {
  return (
    <section style={{ ...card, padding: '20px 22px' }} aria-label={title}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: hint ? 4 : 16 }}>
        <span style={{ width: 28, height: 28, borderRadius: '50%', background: ds.teal, color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: 14, flex: 'none' }}>{n}</span>
        <h2 style={{ margin: 0, fontSize: 18, color: ds.dark }}>{title}</h2>
      </div>
      {hint && <div style={{ color: ds.gray, fontSize: 14, margin: '0 0 14px 40px' }}>{hint}</div>}
      {children}
    </section>)
}

function Counter({ value, onChange, min = 0, max = 99, label }) {
  const b = { width: 42, height: 42, border: 0, background: '#fff', color: ds.teal, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }
  return (
    <div style={{ display: 'inline-flex', alignItems: 'center', border: `1.5px solid ${ds.border}`, borderRadius: 10, overflow: 'hidden', background: '#fff' }}>
      <button type="button" style={{ ...b, opacity: value <= min ? 0.4 : 1, cursor: value <= min ? 'not-allowed' : 'pointer' }} disabled={value <= min} aria-label={`Fewer ${label}`} onClick={() => onChange(value - 1)}><Minus size={18} aria-hidden="true" /></button>
      <span style={{ minWidth: 38, textAlign: 'center', fontWeight: 700, fontSize: 16, color: ds.dark }} aria-live="polite">{value}</span>
      <button type="button" style={{ ...b, opacity: value >= max ? 0.4 : 1, cursor: value >= max ? 'not-allowed' : 'pointer' }} disabled={value >= max} aria-label={`More ${label}`} onClick={() => onChange(value + 1)}><Plus size={18} aria-hidden="true" /></button>
    </div>)
}

function Seg({ value, options, onChange, label }) {
  return (
    <div role="group" aria-label={label} style={{ display: 'inline-flex', flexWrap: 'wrap', gap: 1, background: ds.border, border: `1.5px solid ${ds.border}`, borderRadius: 10, overflow: 'hidden' }}>
      {options.map(([k, v]) => (
        <button key={k} type="button" aria-pressed={value === k} onClick={() => onChange(k)}
          style={{ minHeight: 42, padding: '0 16px', border: 0, cursor: 'pointer', fontFamily: ds.fontDm, fontSize: 14, background: value === k ? ds.mint : '#fff', color: value === k ? ds.tealDark : ds.dark, fontWeight: value === k ? 700 : 600 }}>{v}</button>))}
    </div>)
}

const quick = (on) => ({ display: 'inline-flex', alignItems: 'center', minHeight: 36, padding: '0 14px', borderRadius: 999, cursor: 'pointer', fontFamily: ds.fontDm, fontSize: 14, fontWeight: 600,
  border: `1.5px solid ${on ? ds.teal : ds.border}`, background: on ? ds.mint : '#fff', color: on ? ds.tealDark : ds.dark })
const note = (tone) => ({ margin: '10px 0 0', padding: '10px 12px', borderRadius: 10, fontSize: 14,
  background: tone === 'warn' ? '#FFF7E0' : '#F2F5FD', border: `1px solid ${tone === 'warn' ? '#F0D78A' : '#C9D6F7'}`, color: tone === 'warn' ? '#7A5300' : ds.dark })

export default function BookingForm({ property, prefill, onBooked }) {
  const today = isoToday()
  const wide = !useIsMobile()
  const [ci, setCi] = useState(prefill?.check_in || today)
  const [co, setCo] = useState(prefill?.check_out || addDays(prefill?.check_in || today, 1))
  const [av, setAv] = useState(null)
  const [picks, setPicks] = useState([])           // [{ id, typeId, unitId|null, guest_name, adults, children }]
  const [openFor, setOpenFor] = useState(null)     // pick id whose room numbers are showing
  const [guest, setGuest] = useState({ guest_name: '', guest_phone: '', guest_email: '', company: '', notes: '', source: 'walk_in', check_in_now: false, id_type: '', id_number: '' })
  const [opts, setOpts] = useState({ discount_limit_pct: 0, is_manager: false })
  const [accts, setAccts] = useState([])
  const [disc, setDisc] = useState({ on: false, kind: 'percent', value: '', reason: '' })
  const [pay, setPay] = useState({ kind: 'later', other: '', method: 'cash', account: '', reference: '' })
  const [payTouched, setPayTouched] = useState(false)
  const [err, setErr] = useState('')
  const [field, setField] = useState('')
  const [busy, setBusy] = useState(false)
  const wantUnit = useRef(prefill?.unit || null)   // a room clicked on the calendar: pick it once rooms have loaded
  const nextId = useRef(1)
  const guestRef = useRef(null)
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

  const mk = (typeId, unitId = null) => ({ id: nextId.current++, typeId, unitId, guest_name: '', adults: 1, children: 0 })
  useEffect(() => {
    if (!av || !wantUnit.current) return
    const u = wantUnit.current
    wantUnit.current = null
    const t = av.types.find((x) => String(x.unit_type_id) === String(u.unit_type_id))
    if (t && t.units.some((x) => x.id === u.id)) { const p = mk(t.unit_type_id, u.id); setPicks([p]); setOpenFor(p.id) }
  }, [av]) // eslint-disable-line react-hooks/exhaustive-deps

  const hasPick = picks.length > 0
  useEffect(() => { if (hasPick && guestRef.current) guestRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' }) }, [hasPick])

  const setG = (k, v) => setGuest((g) => ({ ...g, [k]: v }))
  const setP = (id, patch) => setPicks((ps) => ps.map((p) => (p.id === id ? { ...p, ...patch } : p)))
  const setDates = (a, b) => { setCi(a); setCo(b); setPicks([]); setOpenFor(null) }
  const typeOf = (p) => av?.types.find((t) => t.unit_type_id === p.typeId)
  const unitOf = (p) => typeOf(p)?.units.find((u) => u.id === p.unitId)
  const rooms = picks.map((p) => ({ p, t: typeOf(p), u: unitOf(p) })).filter((x) => x.t)
  const multi = rooms.length > 1
  const count = (typeId) => picks.filter((p) => p.typeId === typeId).length
  const taken = (id) => new Set(picks.filter((p) => p.id !== id && p.unitId).map((p) => p.unitId))
  const addRoom = (typeId) => { if (picks.length < MAX_ROOMS) { const p = mk(typeId); setPicks((ps) => [...ps, p]) } }
  const removeRoom = (id) => { setPicks((ps) => ps.filter((p) => p.id !== id)); if (openFor === id) setOpenFor(null) }

  const tooMany = rooms.some(({ p, t }) => p.adults + p.children > Number(t.max_guests || 0))
  const canCheckInNow = ci === today && rooms.some(({ p, t, u }) => (p.unitId ? u?.state === 'ready' : (t.available || 0) >= count(t.unit_type_id)))
  const checkNow = !!(guest.check_in_now && canCheckInNow)
  const named = !!guest.guest_name.trim()

  // ---- money
  const total = rooms.reduce((s, x) => s + Number(x.t.total_kobo || 0), 0)
  const depositDue = rooms.reduce((s, x) => s + Number(x.t.deposit_due_kobo || 0), 0)
  const limit = Number(opts.discount_limit_pct || 0)
  const dv = Number(disc.value)
  const discKobo = !disc.on || !(dv > 0) ? 0 : (disc.kind === 'percent' ? Math.round(total * dv / 100) : toKobo(dv))
  const discOk = disc.on && discKobo > 0 && discKobo <= total && disc.reason.trim().length >= 3 && (disc.kind !== 'percent' || dv <= 100)
  const allowed = Math.floor(total * limit / 100)
  const needsApproval = discOk && !opts.is_manager && discKobo > allowed
  const appliedNow = discOk && !needsApproval ? discKobo : 0
  const effective = total - appliedNow
  const payKind = pay.kind === 'deposit' && depositDue <= 0 ? 'later' : pay.kind
  const payKobo = payKind === 'deposit' ? Math.min(depositDue, effective) : payKind === 'full' ? effective : payKind === 'other' ? toKobo(pay.other) : 0
  const acctKind = pay.method === 'pos' ? 'pos' : pay.method === 'bank_transfer' ? 'bank' : null
  const acctOpts = acctKind ? accts.filter((a) => a.kind === acctKind) : []
  const acctId = acctOpts.length === 1 ? acctOpts[0].id : pay.account
  const payIssue = payKind === 'later' ? '' : payKobo <= 0 ? 'Enter the amount the guest is paying' : payKobo > effective ? 'That is more than the guest owes' : acctOpts.length && !acctId ? (acctKind === 'pos' ? 'Choose the POS terminal' : 'Choose the bank account') : ''
  const discIssue = disc.on && !discOk ? 'Finish the discount or switch it off' : ''
  const canSave = !busy && rooms.length > 0 && named && !tooMany && !payIssue && !discIssue

  useEffect(() => { if (!payTouched && depositDue > 0 && pay.kind === 'later') setPay((x) => ({ ...x, kind: 'deposit' })) }, [depositDue]) // eslint-disable-line react-hooks/exhaustive-deps

  const submit = async () => {
    setBusy(true); setErr(''); setField('')
    try {
      const r = await createBooking(property.id, {
        check_in: ci, check_out: co,
        rooms: rooms.map(({ p }) => ({ unit_type_id: p.typeId, unit_id: p.unitId || null, guest_name: p.guest_name.trim() || null, adults: p.adults, children: p.children })),
        guest_name: guest.guest_name.trim(), guest_phone: guest.guest_phone.trim() || null, guest_email: guest.guest_email.trim() || null,
        company: multi ? (guest.company.trim() || null) : null,
        notes: guest.notes.trim() || null, source: guest.source, check_in_now: checkNow,
        id_type: guest.id_type.trim() || null, id_number: guest.id_number.trim() || null,
        ...(disc.on ? { discount: { ...(disc.kind === 'percent' ? { percent: dv } : { amount_kobo: toKobo(dv) }), reason: disc.reason.trim() } } : {}),
        payment: payKind === 'later' ? { kind: 'later' }
          : { kind: payKind, ...(payKind === 'other' ? { amount_kobo: payKobo } : {}), method: pay.method, reference: pay.reference.trim() || null, payment_account_id: acctId || null },
      })
      onBooked(r)
    } catch (e) { setErr(hospError(e, 'Could not save the booking.')); setField(hospErrorField(e) || ''); load(true); window.scrollTo({ top: 0, behavior: 'smooth' }) } finally { setBusy(false) }
  }

  const types = av ? [...av.types].sort((a, b) => (a.units.length === 0) - (b.units.length === 0)) : []
  const why = !rooms.length ? 'Choose a room to continue' : !named ? 'Add the guest’s name to save' : tooMany ? 'Too many guests for a room' : discIssue || payIssue
  const saveLabel = busy ? 'Saving…' : checkNow ? 'Book and check in' : payKobo > 0 ? `Save and take ${money(payKobo)}` : 'Save booking'
  const saveBtn = <button type="button" style={{ ...disabled(btnP, !canSave), width: wide ? '100%' : 'auto', minHeight: 46, fontSize: 15 }} disabled={!canSave} onClick={submit}>{saveLabel}</button>

  const summary = (
    <aside style={{ ...card, display: 'grid', gap: 12 }} aria-label="Booking summary">
      <div><h2 style={{ margin: 0, fontSize: 17, color: ds.dark }}>Your booking</h2>
        <div style={{ color: ds.gray, fontSize: 14 }}>{niceDay(ci)} → {niceDay(co)} · {nights} night{nights === 1 ? '' : 's'}</div></div>
      {rooms.length ? (
        <>
          <div style={{ display: 'grid', gap: 8, borderTop: `1px solid ${ds.border}`, borderBottom: `1px solid ${ds.border}`, padding: '12px 0' }}>
            {rooms.map(({ p, t, u }) => (
              <div key={p.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                <div><div style={{ fontWeight: 600, color: ds.dark }}>{t.name}</div>
                  <div style={{ color: ds.gray, fontSize: 14 }}>{u ? `Room ${u.number}${u.state === 'soon' ? ` · ready about ${timeOf(u.ready_at)}` : ''}` : 'Any ready room'}</div></div>
                <div style={{ fontWeight: 600, color: ds.dark }}>{money(t.total_kobo)}</div>
              </div>))}
          </div>
          {appliedNow > 0 && <div style={{ display: 'flex', justifyContent: 'space-between' }}><span style={{ color: ds.gray }}>Discount</span><strong style={{ color: '#1E7A46' }}>−{money(appliedNow)}</strong></div>}
          {needsApproval && <div style={{ ...note('warn'), margin: 0 }}>Discount of {money(discKobo)} waits for a manager.</div>}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}><span style={{ color: ds.gray }}>Total</span><strong style={{ fontSize: 20, color: ds.dark }}>{money(effective)}</strong></div>
          {depositDue > 0 && <div style={{ display: 'flex', justifyContent: 'space-between' }}><span style={{ color: ds.gray }}>Deposit due</span><strong style={{ color: ds.dark }}>{money(depositDue)}</strong></div>}
          {payKobo > 0 && <div style={{ display: 'flex', justifyContent: 'space-between' }}><span style={{ color: ds.gray }}>Paying now</span><strong style={{ color: ds.dark }}>{money(payKobo)}</strong></div>}
          {payKobo > 0 && <div style={{ display: 'flex', justifyContent: 'space-between' }}><span style={{ color: ds.gray }}>Left to pay</span><strong style={{ color: ds.dark }}>{money(Math.max(0, effective - payKobo))}</strong></div>}
        </>) : <div style={{ color: ds.gray, fontSize: 14, borderTop: `1px solid ${ds.border}`, paddingTop: 12 }}>No room chosen yet.</div>}
      {saveBtn}
      {why && <div style={{ color: ds.gray, fontSize: 13.5, textAlign: 'center' }}>{why}</div>}
    </aside>)

  return (
    <div style={{ display: 'grid', gridTemplateColumns: wide ? 'minmax(0, 1fr) 340px' : 'minmax(0, 1fr)', gap: 20, alignItems: 'start' }}>
      <div style={{ display: 'grid', gap: 14, minWidth: 0 }}>
        {err && <div style={{ ...errBox, marginBottom: 0 }} role="alert">{err}</div>}

        <Step n="1" title="Stay">
          <div style={grid}>
            <div><label style={lab} htmlFor="bk-ci">Check-in</label>
              <input id="bk-ci" style={inp} type="date" min={today} value={ci} onChange={(e) => { if (e.target.value) setDates(e.target.value, addDays(e.target.value, nights)) }} />
              <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                <button type="button" style={quick(ci === today)} onClick={() => setDates(today, addDays(today, nights))}>Today</button>
                <button type="button" style={quick(ci === addDays(today, 1))} onClick={() => setDates(addDays(today, 1), addDays(today, 1 + nights))}>Tomorrow</button>
              </div></div>
            <div><span style={lab} id="bk-n">Nights</span>
              <Counter value={nights} min={1} max={MAX_NIGHTS} label="nights" onChange={(n) => setDates(ci, addDays(ci, n))} /></div>
            <div><label style={lab} htmlFor="bk-co">Check-out</label>
              <input id="bk-co" style={inp} type="date" min={addDays(ci, 1)} value={co} onChange={(e) => { if (e.target.value) setDates(ci, e.target.value) }} />
              <div style={{ color: ds.gray, fontSize: 13.5, marginTop: 8 }}>Moves when you change the nights.</div></div>
          </div>
        </Step>

        {av && (
          <Step n="2" title="Rooms" hint="Add a room for each one the guest needs. A ready room is chosen for you, or pick a room number.">
            {av.types.length === 0 && <p style={{ color: ds.gray, margin: 0 }}>No room types yet. Add some under Hotel &amp; Shortlets › Rooms and prices.</p>}
            <div style={{ display: 'grid', gap: 10 }}>
              {types.map((t) => {
                const n = count(t.unit_type_id)
                const sold = t.units.length === 0
                if (sold) {
                  return (
                    <div key={t.unit_type_id} style={{ border: `1.5px solid ${ds.border}`, borderRadius: 12, padding: '14px 16px', background: ds.light, display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                      <div style={{ flex: 1, minWidth: 180 }}><div style={{ fontWeight: 700, fontSize: 16, color: '#3B4254' }}>{t.name}</div>
                        <div style={{ color: ds.gray, fontSize: 14 }}>Sold out for these dates{t.next_available ? '' : ' · nothing free in the next two weeks'}</div></div>
                      {t.next_available && <button type="button" style={{ ...btnG, minHeight: 38 }} onClick={() => setDates(t.next_available, addDays(t.next_available, av.nights))}>Try {niceDay(t.next_available)}</button>}
                    </div>)
                }
                const full = n >= t.units.length || picks.length >= MAX_ROOMS
                return (
                  <div key={t.unit_type_id} style={{ border: `1.5px solid ${n ? ds.teal : ds.border}`, borderRadius: 12, padding: '14px 16px', background: n ? '#F7F9FE' : '#fff' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
                      <div style={{ flex: 1, minWidth: 190 }}>
                        <div style={{ fontWeight: 700, fontSize: 16, color: ds.dark }}>{t.name}{n > 0 && <span style={{ marginLeft: 8, color: ds.tealDark, fontSize: 14 }}>× {n} added</span>}</div>
                        <div style={{ color: ds.gray, fontSize: 14 }}>Sleeps {t.max_guests} · {money(t.avg_rate_kobo)} a night · {t.units.length} free</div>
                      </div>
                      <div style={{ textAlign: 'right' }}><div style={{ fontWeight: 700, color: ds.dark }}>{money(t.total_kobo)}</div>
                        <div style={{ color: ds.gray, fontSize: 13.5 }}>{av.nights} night{av.nights === 1 ? '' : 's'}</div></div>
                      <button type="button" aria-label={`${n ? 'Add another' : 'Add'} ${t.name}`} style={{ ...disabled(n ? btnG : btnP, full), minWidth: 118 }} disabled={full} onClick={() => addRoom(t.unit_type_id)}>
                        {n ? <><Plus size={16} aria-hidden="true" />Add another</> : 'Add room'}</button>
                    </div>
                    {n > 0 && full && picks.length < MAX_ROOMS && <div style={{ color: ds.gray, fontSize: 13.5, marginTop: 8 }}>That is every free {t.name} room.</div>}
                  </div>)
              })}
            </div>

            {rooms.length > 0 && (
              <div style={{ marginTop: 16 }}>
                <div style={{ fontWeight: 700, color: ds.dark, marginBottom: 8 }}>Rooms in this booking ({rooms.length})</div>
                <div style={{ display: 'grid', gap: 8 }}>
                  {rooms.map(({ p, t, u }, i) => {
                    const showNumbers = openFor === p.id
                    const blocked = taken(p.id)
                    return (
                      <div key={p.id} style={{ border: `1.5px solid ${ds.border}`, borderRadius: 12, padding: '10px 14px', background: '#fff' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                          <span style={{ fontWeight: 700, color: ds.dark }}>{i + 1}. {t.name}</span>
                          <span style={{ color: ds.gray, fontSize: 14, flex: 1 }}>{u ? `Room ${u.number}` : 'Any ready room'}</span>
                          <button type="button" style={quick(showNumbers)} onClick={() => setOpenFor(showNumbers ? null : p.id)}>{showNumbers ? 'Done' : 'Pick a room number'}</button>
                          <button type="button" aria-label={`Remove room ${i + 1}`} title="Remove this room" style={{ ...quick(false), padding: '0 10px' }} onClick={() => removeRoom(p.id)}><X size={16} aria-hidden="true" /></button>
                        </div>
                        {showNumbers && (
                          <div style={{ marginTop: 10, paddingTop: 10, borderTop: `1px solid ${ds.border}` }}>
                            <div style={{ color: ds.gray, fontSize: 14, marginBottom: 8 }}>Green means ready now. Amber is not ready yet. <button type="button" style={{ ...quick(false), minHeight: 30, marginLeft: 4 }} onClick={() => { setP(p.id, { unitId: null }); setOpenFor(null) }}>Any ready room</button></div>
                            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                              {t.units.filter((x) => !blocked.has(x.id)).map((x) => {
                                const on = p.unitId === x.id
                                const soon = x.state === 'soon'
                                return (
                                  <button key={x.id} type="button" aria-pressed={on} onClick={() => setP(p.id, { unitId: x.id })} title={soon ? `${x.why}, about ${timeOf(x.ready_at)}` : 'Ready'}
                                    style={{ display: 'inline-flex', alignItems: 'center', gap: 7, minHeight: 40, padding: '0 12px', borderRadius: 10, cursor: 'pointer', fontFamily: ds.fontDm, fontSize: 14, fontWeight: 600,
                                      border: `1.5px solid ${on ? ds.teal : ds.border}`, background: on ? ds.teal : '#fff', color: on ? '#fff' : ds.dark }}>
                                    <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: '50%', flex: 'none', background: soon ? '#D69E2E' : '#27AE60', boxShadow: on ? '0 0 0 1.5px #fff' : 'none' }} />
                                    {x.number} · {soon ? `ready about ${timeOf(x.ready_at)}` : 'Ready'}
                                  </button>)
                              })}
                            </div>
                          </div>)}
                      </div>)
                  })}
                </div>
              </div>)}
            {av.available_soon.length > 0 && <p style={{ margin: '12px 0 0', color: ds.gray, fontSize: 13.5 }}>“Ready about” times are estimates until the room is cleaned. Booking a room that is not ready is fine; check the guest in once it is.</p>}
          </Step>)}

        {rooms.length > 0 && (
          <div ref={guestRef} style={{ scrollMarginTop: 12 }}>
            <Step n="3" title="Guest" hint={multi ? 'The person or company booking. You can give each room its own guest below.' : undefined}>
              <div style={grid}>
                <div><label style={lab} htmlFor="gs-n">{multi ? 'Booked by' : 'Guest name'}</label>
                  <input id="gs-n" style={{ ...inp, ...(field === 'guest_name' ? { borderColor: '#C53030' } : {}) }} maxLength={120} autoComplete="off" value={guest.guest_name} onChange={(e) => setG('guest_name', e.target.value)} /></div>
                <div><label style={lab} htmlFor="gs-p">Phone</label>
                  <input id="gs-p" style={inp} inputMode="tel" maxLength={40} value={guest.guest_phone} onChange={(e) => setG('guest_phone', e.target.value)} /></div>
                <div><label style={lab} htmlFor="gs-e">Email (optional)</label>
                  <input id="gs-e" style={inp} type="email" maxLength={200} value={guest.guest_email} onChange={(e) => setG('guest_email', e.target.value)} /></div>
                {multi && <div><label style={lab} htmlFor="gs-c">Company or group (optional)</label>
                  <input id="gs-c" style={inp} maxLength={120} value={guest.company} onChange={(e) => setG('company', e.target.value)} /></div>}
              </div>
              {!multi && (
                <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap', marginTop: 16 }}>
                  <div><span style={lab}>Adults</span><Counter value={rooms[0].p.adults} min={1} max={50} label="adults" onChange={(n) => setP(rooms[0].p.id, { adults: n })} /></div>
                  <div><span style={lab}>Children</span><Counter value={rooms[0].p.children} min={0} max={50} label="children" onChange={(n) => setP(rooms[0].p.id, { children: n })} /></div>
                </div>)}
              {multi && (
                <div style={{ display: 'grid', gap: 10, marginTop: 16 }}>
                  {rooms.map(({ p, t }, i) => {
                    const over = p.adults + p.children > Number(t.max_guests || 0)
                    return (
                      <div key={p.id} style={{ border: `1.5px solid ${over ? '#C53030' : ds.border}`, borderRadius: 12, padding: '12px 14px' }}>
                        <div style={{ fontWeight: 700, color: ds.dark, marginBottom: 8 }}>Room {i + 1} · {t.name}</div>
                        <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', alignItems: 'flex-end' }}>
                          <div style={{ flex: '1 1 200px' }}><label style={lab} htmlFor={`rg-${p.id}`}>Guest name (optional)</label>
                            <input id={`rg-${p.id}`} style={inp} maxLength={120} placeholder={guest.guest_name || 'Same as the person booking'} value={p.guest_name} onChange={(e) => setP(p.id, { guest_name: e.target.value })} /></div>
                          <div><span style={lab}>Adults</span><Counter value={p.adults} min={1} max={50} label={`adults in room ${i + 1}`} onChange={(n) => setP(p.id, { adults: n })} /></div>
                          <div><span style={lab}>Children</span><Counter value={p.children} min={0} max={50} label={`children in room ${i + 1}`} onChange={(n) => setP(p.id, { children: n })} /></div>
                        </div>
                        {over && <p role="alert" style={{ margin: '8px 0 0', color: '#C53030', fontSize: 14 }}>{t.name} sleeps up to {t.max_guests}.</p>}
                      </div>)
                  })}
                </div>)}
              <div style={{ marginTop: 16 }}><span style={lab}>How did they book</span><Seg value={guest.source} options={SOURCES} label="How did they book" onChange={(v) => setG('source', v)} /></div>
              {!multi && tooMany && <p role="alert" style={{ margin: '10px 0 0', color: '#C53030', fontSize: 14 }}>{rooms[0].t.name} sleeps up to {rooms[0].t.max_guests}. Reduce the number of guests or pick a bigger room type.</p>}
              <div style={{ marginTop: 16 }}><label style={lab} htmlFor="gs-t">Notes (optional)</label>
                <input id="gs-t" style={inp} maxLength={2000} value={guest.notes} onChange={(e) => setG('notes', e.target.value)} /></div>
              {canCheckInNow && (
                <div style={{ marginTop: 16, background: '#F2F5FD', border: '1px solid #C9D6F7', borderRadius: 12, padding: '14px 16px' }}>
                  <label style={{ display: 'flex', alignItems: 'flex-start', gap: 12, cursor: 'pointer' }}>
                    <input type="checkbox" style={{ width: 20, height: 20, marginTop: 2, flex: 'none' }} checked={guest.check_in_now} onChange={(e) => setG('check_in_now', e.target.checked)} />
                    <span><strong style={{ color: ds.dark }}>{multi ? 'Check in the ready rooms now' : 'Check them in now'}</strong>
                      <span style={{ display: 'block', color: ds.gray, fontSize: 14 }}>{multi ? 'Rooms that are not ready stay booked; you will be told which.' : 'The guest is here and the room is ready.'}</span></span>
                  </label>
                  {guest.check_in_now && (
                    <div style={{ ...grid, marginTop: 12 }}>
                      <div><label style={lab} htmlFor="gs-it">ID type (if required)</label>
                        <input id="gs-it" style={inp} maxLength={40} placeholder="Passport, NIN, driver’s licence…" value={guest.id_type} onChange={(e) => setG('id_type', e.target.value)} /></div>
                      <div><label style={lab} htmlFor="gs-in">ID number</label>
                        <input id="gs-in" style={{ ...inp, ...(field === 'id_number' ? { borderColor: '#C53030' } : {}) }} maxLength={60} value={guest.id_number} onChange={(e) => setG('id_number', e.target.value)} /></div>
                    </div>)}
                </div>)}
            </Step>
          </div>)}

        {rooms.length > 0 && named && (
          <Step n="4" title="Discount and payment" hint={multi ? 'Applies to all the rooms together.' : undefined}>
            {!disc.on ? (
              <button type="button" style={quick(false)} onClick={() => setDisc((x) => ({ ...x, on: true }))}><Plus size={15} aria-hidden="true" />Add a discount</button>
            ) : (
              <div style={{ border: `1.5px solid ${ds.border}`, borderRadius: 12, padding: '12px 14px' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                  <strong style={{ color: ds.dark }}>Discount</strong>
                  <button type="button" style={quick(false)} onClick={() => setDisc({ on: false, kind: 'percent', value: '', reason: '' })}>Remove</button>
                </div>
                <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'flex-end' }}>
                  <div><span style={lab}>Give it as</span><Seg value={disc.kind} options={[['percent', 'Percent'], ['amount', 'Amount (₦)']]} label="Discount type" onChange={(k) => setDisc((x) => ({ ...x, kind: k, value: '' }))} /></div>
                  <div style={{ width: 130 }}><label style={lab} htmlFor="dc-v">{disc.kind === 'percent' ? 'Percent' : 'Naira'}</label>
                    <input id="dc-v" style={inp} inputMode="decimal" value={disc.value} onChange={(e) => setDisc((x) => ({ ...x, value: e.target.value.replace(/[^0-9.]/g, '') }))} /></div>
                  <div style={{ flex: '1 1 220px' }}><label style={lab} htmlFor="dc-r">What for</label>
                    <input id="dc-r" style={inp} maxLength={200} placeholder="Regular guest, corporate rate…" value={disc.reason} onChange={(e) => setDisc((x) => ({ ...x, reason: e.target.value }))} /></div>
                </div>
                {discOk && !needsApproval && <p style={note('info')}>{money(discKobo)} off. It goes on the bill when you save.</p>}
                {needsApproval && <p style={note('warn')}>{limit > 0 ? `You can give up to ${limit}% (${money(allowed)}) without a manager.` : 'Only a manager can give a discount.'} The booking is saved now. A manager is asked to approve {money(discKobo)}, and it is added to the bill once they do.</p>}
                {disc.on && !opts.is_manager && !needsApproval && limit > 0 && <p style={{ margin: '8px 0 0', color: ds.gray, fontSize: 13.5 }}>Your limit without a manager is {limit}% of the room price.</p>}
              </div>)}

            <div style={{ marginTop: 18 }}>
              <span style={lab}>Payment</span>
              <Seg value={payKind} label="When is the guest paying"
                options={[...(depositDue > 0 ? [['deposit', `Deposit ${money(depositDue)}`]] : []), ['full', `Pay in full ${money(effective)}`], ['other', 'Other amount'], ['later', 'Pay later']]}
                onChange={(k) => { setPayTouched(true); setPay((x) => ({ ...x, kind: k })) }} />
              {payKind === 'other' && (
                <div style={{ marginTop: 12, width: 200 }}><label style={lab} htmlFor="pm-o">Amount (₦)</label>
                  <input id="pm-o" style={inp} inputMode="decimal" value={pay.other} onChange={(e) => setPay((x) => ({ ...x, other: e.target.value.replace(/[^0-9.]/g, '') }))} /></div>)}
              {payKind !== 'later' && (
                <div style={{ marginTop: 14, display: 'grid', gap: 12 }}>
                  <div><span style={lab}>How is the guest paying</span><Seg value={pay.method} options={METHODS} label="Payment method" onChange={(m) => setPay((x) => ({ ...x, method: m, account: '' }))} /></div>
                  {acctOpts.length > 1 && (
                    <div style={{ maxWidth: 360 }}><label style={lab} htmlFor="pm-a">{acctKind === 'pos' ? 'Which POS terminal' : 'Which bank account'}</label>
                      <select id="pm-a" style={inp} value={pay.account} onChange={(e) => setPay((x) => ({ ...x, account: e.target.value }))}>
                        <option value="">Choose…</option>
                        {acctOpts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
                      </select></div>)}
                  {acctOpts.length === 1 && <div style={{ color: ds.gray, fontSize: 14 }}>{acctKind === 'pos' ? 'Terminal' : 'Account'}: <strong style={{ color: ds.dark }}>{acctOpts[0].label}</strong></div>}
                  <div style={{ maxWidth: 360 }}><label style={lab} htmlFor="pm-r">Reference (optional)</label>
                    <input id="pm-r" style={inp} maxLength={200} placeholder="Transfer or POS reference" value={pay.reference} onChange={(e) => setPay((x) => ({ ...x, reference: e.target.value }))} /></div>
                  {multi && payKobo > 0 && <p style={{ ...note('info'), margin: 0 }}>One payment for all {rooms.length} rooms. It is shared between the rooms in proportion to what each one owes.</p>}
                </div>)}
              {payKind === 'later' && <p style={{ margin: '10px 0 0', color: ds.gray, fontSize: 14 }}>Nothing is taken now. You can take a payment from the booking later.</p>}
            </div>
          </Step>)}
      </div>

      {wide
        ? <div style={{ position: 'sticky', top: 16 }}>{summary}</div>
        : (
          <div style={{ position: 'sticky', bottom: 0, zIndex: 5, background: '#fff', borderTop: `1px solid ${ds.border}`, margin: '0 -16px -16px', padding: '10px 16px', display: 'flex', alignItems: 'center', gap: 12, boxShadow: '0 -4px 16px rgba(0,0,0,0.06)' }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 700, color: ds.dark }}>{rooms.length ? money(effective) : 'No room yet'}</div>
              <div style={{ color: ds.gray, fontSize: 13, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{rooms.length ? `${rooms.length} room${rooms.length === 1 ? '' : 's'} · ${nights} night${nights === 1 ? '' : 's'}` : why}</div>
              {rooms.length > 0 && why && <div style={{ color: ds.gray, fontSize: 13 }}>{why}</div>}
            </div>
            {saveBtn}
          </div>)}
    </div>
  )
}

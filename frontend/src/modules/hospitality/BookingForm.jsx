/**
 * frontend/src/modules/hospitality/BookingForm.jsx
 * BOOKING-FLOW-1 (stage A) — a walk-in, phone or staff booking as three numbered steps on one page:
 * 1 Stay (dates, nights), 2 Room (cards, ready/cleaning room numbers), 3 Guest. A summary stays in view
 * (a side panel on desktop, a bottom bar on phones). Money is not collected here yet (stage B).
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, Minus, Plus } from 'lucide-react'
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import { card, lab, inp, btnP, btnG, disabled, errBox, nairaShort } from '../inventory/stockUi'
import {
  getAvailability, createReservation, hospError, hospErrorField, toNaira, isoToday, addDays, niceDay,
} from '../../services/hospitality.service'

const grid = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12, alignItems: 'start' }
const timeOf = (iso) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
const money = (kobo) => nairaShort(toNaira(kobo))
const nightsBetween = (a, b) => Math.round((new Date(`${b}T00:00:00`) - new Date(`${a}T00:00:00`)) / 86400000)
const MAX_NIGHTS = 90
const SOURCES = [['walk_in', 'Walk-in'], ['phone', 'Phone or WhatsApp'], ['staff', 'Other']]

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

export default function BookingForm({ property, prefill, onBooked }) {
  const today = isoToday()
  const wide = !useIsMobile()
  const [ci, setCi] = useState(prefill?.check_in || today)
  const [co, setCo] = useState(prefill?.check_out || addDays(prefill?.check_in || today, 1))
  const [av, setAv] = useState(null)
  const [pick, setPick] = useState(null)   // { typeId, unitId|null }
  const [numbersFor, setNumbersFor] = useState(null)   // room type whose room numbers are showing
  const [guest, setGuest] = useState({ guest_name: '', guest_phone: '', guest_email: '', adults: 1, children: 0, notes: '', source: 'walk_in', check_in_now: false, id_type: '', id_number: '' })
  const [err, setErr] = useState('')
  const [field, setField] = useState('')
  const [busy, setBusy] = useState(false)
  const wantUnit = useRef(prefill?.unit || null)   // a room clicked on the calendar: pick it once rooms have loaded
  const guestRef = useRef(null)
  const nights = ci && co && co > ci ? nightsBetween(ci, co) : 1

  const load = useCallback((keepErr = false) => {
    if (!ci || !co || co <= ci) { setAv(null); return }
    if (!keepErr) setErr('')
    getAvailability(property.id, ci, co).then(setAv).catch((e) => { setAv(null); setErr(hospError(e)) })
  }, [property.id, ci, co])
  useEffect(() => { load() }, [load])

  useEffect(() => {
    if (!av || !wantUnit.current) return
    const u = wantUnit.current
    wantUnit.current = null
    const t = av.types.find((x) => String(x.unit_type_id) === String(u.unit_type_id))
    if (t && t.units.some((x) => x.id === u.id)) { setPick({ typeId: t.unit_type_id, unitId: u.id }); setNumbersFor(t.unit_type_id) }
  }, [av])

  const hasPick = !!pick
  useEffect(() => { if (hasPick && guestRef.current) guestRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' }) }, [hasPick])

  const setG = (k, v) => setGuest((g) => ({ ...g, [k]: v }))
  const setDates = (a, b) => { setCi(a); setCo(b); setPick(null); setNumbersFor(null) }
  const chosen = av?.types.find((t) => t.unit_type_id === pick?.typeId)
  const chosenUnit = chosen?.units.find((u) => u.id === pick?.unitId)
  const guests = (Number(guest.adults) || 0) + (Number(guest.children) || 0)
  const tooMany = !!chosen && guests > Number(chosen.max_guests || 0)
  const canCheckInNow = ci === today && (pick?.unitId ? chosenUnit?.state === 'ready' : (chosen?.available || 0) > 0)
  const checkNow = !!(guest.check_in_now && canCheckInNow)
  const named = !!guest.guest_name.trim()
  const canSave = !busy && !!pick && !!chosen && named && !tooMany

  const submit = async () => {
    setBusy(true); setErr(''); setField('')
    try {
      const r = await createReservation(property.id, {
        unit_type_id: pick.typeId, unit_id: pick.unitId || null, check_in: ci, check_out: co,
        adults: Number(guest.adults) || 1, children: Number(guest.children) || 0,
        guest_name: guest.guest_name.trim(), guest_phone: guest.guest_phone.trim() || null, guest_email: guest.guest_email.trim() || null,
        notes: guest.notes.trim() || null, source: guest.source,
        check_in_now: checkNow,
        id_type: guest.id_type.trim() || null, id_number: guest.id_number.trim() || null,
      })
      onBooked(r)
    } catch (e) { setErr(hospError(e, 'Could not save the booking.')); setField(hospErrorField(e) || ''); load(true); window.scrollTo({ top: 0, behavior: 'smooth' }) } finally { setBusy(false) }
  }

  const types = av ? [...av.types].sort((a, b) => (a.units.length === 0) - (b.units.length === 0)) : []
  const why = !pick ? 'Choose a room to continue' : !named ? 'Add the guest’s name to save' : tooMany ? 'Too many guests for this room' : ''
  const saveLabel = busy ? 'Saving…' : checkNow ? 'Book and check in' : 'Save booking'
  const saveBtn = <button type="button" style={{ ...disabled(btnP, !canSave), width: wide ? '100%' : 'auto', minHeight: 46, fontSize: 15 }} disabled={!canSave} onClick={submit}>{saveLabel}</button>

  const summary = (
    <aside style={{ ...card, display: 'grid', gap: 12 }} aria-label="Booking summary">
      <div><h2 style={{ margin: 0, fontSize: 17, color: ds.dark }}>Your booking</h2>
        <div style={{ color: ds.gray, fontSize: 14 }}>{niceDay(ci)} → {niceDay(co)} · {nights} night{nights === 1 ? '' : 's'}</div></div>
      {chosen ? (
        <>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, borderTop: `1px solid ${ds.border}`, borderBottom: `1px solid ${ds.border}`, padding: '12px 0' }}>
            <div><div style={{ fontWeight: 600, color: ds.dark }}>{chosen.name}</div>
              <div style={{ color: ds.gray, fontSize: 14 }}>{chosenUnit ? `Room ${chosenUnit.number}${chosenUnit.state === 'soon' ? ` · ready about ${timeOf(chosenUnit.ready_at)}` : ''}` : 'Any ready room'}</div></div>
            <div style={{ fontWeight: 600, color: ds.dark }}>{money(chosen.total_kobo)}</div>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}><span style={{ color: ds.gray }}>Total</span><strong style={{ fontSize: 20, color: ds.dark }}>{money(chosen.total_kobo)}</strong></div>
          {chosen.deposit_due_kobo > 0 && <div style={{ display: 'flex', justifyContent: 'space-between' }}><span style={{ color: ds.gray }}>Deposit due</span><strong style={{ color: ds.dark }}>{money(chosen.deposit_due_kobo)}</strong></div>}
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
          <Step n="2" title="Room" hint="Pick a room type. A ready room is chosen for you, or pick a room number.">
            {av.types.length === 0 && <p style={{ color: ds.gray, margin: 0 }}>No room types yet. Add some under Hotel &amp; Shortlets › Rooms and prices.</p>}
            <div style={{ display: 'grid', gap: 10 }}>
              {types.map((t) => {
                const sel = pick?.typeId === t.unit_type_id
                const sold = t.units.length === 0
                const showNumbers = !sold && (numbersFor === t.unit_type_id || (sel && !!pick.unitId))
                if (sold) {
                  return (
                    <div key={t.unit_type_id} style={{ border: `1.5px solid ${ds.border}`, borderRadius: 12, padding: '14px 16px', background: ds.light, display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                      <div style={{ flex: 1, minWidth: 180 }}><div style={{ fontWeight: 700, fontSize: 16, color: '#3B4254' }}>{t.name}</div>
                        <div style={{ color: ds.gray, fontSize: 14 }}>Sold out for these dates{t.next_available ? '' : ' · nothing free in the next two weeks'}</div></div>
                      {t.next_available && <button type="button" style={{ ...btnG, minHeight: 38 }} onClick={() => setDates(t.next_available, addDays(t.next_available, av.nights))}>Try {niceDay(t.next_available)}</button>}
                    </div>)
                }
                return (
                  <div key={t.unit_type_id} style={{ border: `1.5px solid ${sel ? ds.teal : ds.border}`, borderRadius: 12, padding: '14px 16px', background: sel ? '#F7F9FE' : '#fff' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
                      <div style={{ flex: 1, minWidth: 190 }}>
                        <div style={{ fontWeight: 700, fontSize: 16, color: ds.dark }}>{t.name}</div>
                        <div style={{ color: ds.gray, fontSize: 14 }}>Sleeps {t.max_guests} · {money(t.avg_rate_kobo)} a night · {t.units.length} free</div>
                      </div>
                      <div style={{ textAlign: 'right' }}><div style={{ fontWeight: 700, color: ds.dark }}>{money(t.total_kobo)}</div>
                        <div style={{ color: ds.gray, fontSize: 13.5 }}>{av.nights} night{av.nights === 1 ? '' : 's'}</div></div>
                      <button type="button" aria-pressed={sel} style={{ ...(sel ? btnP : btnG), minWidth: 118 }} onClick={() => setPick({ typeId: t.unit_type_id, unitId: sel ? pick.unitId : null })}>
                        {sel ? <><Check size={16} aria-hidden="true" />Selected</> : 'Select'}</button>
                    </div>
                    {sel && !showNumbers && (
                      <div style={{ marginTop: 10, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 14 }}>
                        <span style={{ color: ds.gray }}>Room:</span><strong style={{ color: ds.dark }}>Any ready room</strong>
                        <button type="button" style={quick(false)} onClick={() => setNumbersFor(t.unit_type_id)}>Pick a room number</button>
                      </div>)}
                    {showNumbers && (
                      <div style={{ marginTop: 12, paddingTop: 12, borderTop: `1px solid ${ds.border}` }}>
                        <div style={{ color: ds.gray, fontSize: 14, marginBottom: 8 }}>Green means ready now. Amber is not ready yet. <button type="button" style={{ ...quick(false), minHeight: 30, marginLeft: 4 }} onClick={() => { setNumbersFor(null); if (sel) setPick({ typeId: t.unit_type_id, unitId: null }) }}>Any ready room</button></div>
                        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                          {t.units.map((u) => {
                            const on = pick?.unitId === u.id
                            const soon = u.state === 'soon'
                            return (
                              <button key={u.id} type="button" aria-pressed={on} onClick={() => setPick({ typeId: t.unit_type_id, unitId: u.id })} title={soon ? `${u.why}, about ${timeOf(u.ready_at)}` : 'Ready'}
                                style={{ display: 'inline-flex', alignItems: 'center', gap: 7, minHeight: 40, padding: '0 12px', borderRadius: 10, cursor: 'pointer', fontFamily: ds.fontDm, fontSize: 14, fontWeight: 600,
                                  border: `1.5px solid ${on ? ds.teal : ds.border}`, background: on ? ds.teal : '#fff', color: on ? '#fff' : ds.dark }}>
                                <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: '50%', flex: 'none', background: soon ? '#D69E2E' : '#27AE60', boxShadow: on ? '0 0 0 1.5px #fff' : 'none' }} />
                                {u.number} · {soon ? `ready about ${timeOf(u.ready_at)}` : 'Ready'}
                              </button>)
                          })}
                        </div>
                      </div>)}
                  </div>)
              })}
            </div>
            {av.available_soon.length > 0 && <p style={{ margin: '12px 0 0', color: ds.gray, fontSize: 13.5 }}>“Ready about” times are estimates until the room is cleaned. Booking a room that is not ready is fine; check the guest in once it is.</p>}
          </Step>)}

        {pick && chosen && (
          <div ref={guestRef} style={{ scrollMarginTop: 12 }}>
            <Step n="3" title="Guest">
              <div style={grid}>
                <div><label style={lab} htmlFor="gs-n">Guest name</label>
                  <input id="gs-n" style={{ ...inp, ...(field === 'guest_name' ? { borderColor: '#C53030' } : {}) }} maxLength={120} autoComplete="off" value={guest.guest_name} onChange={(e) => setG('guest_name', e.target.value)} /></div>
                <div><label style={lab} htmlFor="gs-p">Phone</label>
                  <input id="gs-p" style={inp} inputMode="tel" maxLength={40} value={guest.guest_phone} onChange={(e) => setG('guest_phone', e.target.value)} /></div>
                <div><label style={lab} htmlFor="gs-e">Email (optional)</label>
                  <input id="gs-e" style={inp} type="email" maxLength={200} value={guest.guest_email} onChange={(e) => setG('guest_email', e.target.value)} /></div>
              </div>
              <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap', marginTop: 16 }}>
                <div><span style={lab}>Adults</span><Counter value={Number(guest.adults) || 1} min={1} max={50} label="adults" onChange={(n) => setG('adults', n)} /></div>
                <div><span style={lab}>Children</span><Counter value={Number(guest.children) || 0} min={0} max={50} label="children" onChange={(n) => setG('children', n)} /></div>
                <div><span style={lab}>How did they book</span><Seg value={guest.source} options={SOURCES} label="How did they book" onChange={(v) => setG('source', v)} /></div>
              </div>
              {tooMany && <p role="alert" style={{ margin: '10px 0 0', color: '#C53030', fontSize: 14 }}>{chosen.name} sleeps up to {chosen.max_guests}. Reduce the number of guests or pick a bigger room type.</p>}
              <div style={{ marginTop: 16 }}><label style={lab} htmlFor="gs-t">Notes (optional)</label>
                <input id="gs-t" style={inp} maxLength={2000} value={guest.notes} onChange={(e) => setG('notes', e.target.value)} /></div>
              {canCheckInNow && (
                <div style={{ marginTop: 16, background: '#F2F5FD', border: '1px solid #C9D6F7', borderRadius: 12, padding: '14px 16px' }}>
                  <label style={{ display: 'flex', alignItems: 'flex-start', gap: 12, cursor: 'pointer' }}>
                    <input type="checkbox" style={{ width: 20, height: 20, marginTop: 2, flex: 'none' }} checked={guest.check_in_now} onChange={(e) => setG('check_in_now', e.target.checked)} />
                    <span><strong style={{ color: ds.dark }}>Check them in now</strong><span style={{ display: 'block', color: ds.gray, fontSize: 14 }}>The guest is here and the room is ready.</span></span>
                  </label>
                  {guest.check_in_now && (
                    <div style={{ ...grid, marginTop: 12 }}>
                      <div><label style={lab} htmlFor="gs-it">ID type (if required)</label>
                        <input id="gs-it" style={inp} maxLength={40} placeholder="Passport, NIN, driver’s licence…" value={guest.id_type} onChange={(e) => setG('id_type', e.target.value)} /></div>
                      <div><label style={lab} htmlFor="gs-in">ID number</label>
                        <input id="gs-in" style={{ ...inp, ...(field === 'id_number' ? { borderColor: '#C53030' } : {}) }} maxLength={60} value={guest.id_number} onChange={(e) => setG('id_number', e.target.value)} /></div>
                    </div>)}
                </div>)}
              {ci === today && pick.unitId && chosenUnit?.state === 'soon' && (
                <p style={{ margin: '14px 0 0', color: ds.gray, fontSize: 14 }}>Room {chosenUnit.number} is ready about {timeOf(chosenUnit.ready_at)}, so it stays booked until you can check the guest in.</p>)}
            </Step>
          </div>)}
      </div>

      {wide
        ? <div style={{ position: 'sticky', top: 16 }}>{summary}</div>
        : (
          <div style={{ position: 'sticky', bottom: 0, zIndex: 5, background: '#fff', borderTop: `1px solid ${ds.border}`, margin: '0 -16px -16px', padding: '10px 16px', display: 'flex', alignItems: 'center', gap: 12, boxShadow: '0 -4px 16px rgba(0,0,0,0.06)' }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 700, color: ds.dark }}>{chosen ? money(chosen.total_kobo) : 'No room yet'}</div>
              <div style={{ color: ds.gray, fontSize: 13, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{chosen ? `${chosen.name}${chosenUnit ? ` · ${chosenUnit.number}` : ''} · ${nights} night${nights === 1 ? '' : 's'}` : why}</div>
              {chosen && why && <div style={{ color: ds.gray, fontSize: 13 }}>{why}</div>}
            </div>
            {saveBtn}
          </div>)}
    </div>
  )
}

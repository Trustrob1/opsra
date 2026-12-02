/**
 * frontend/src/modules/hospitality/BookingForm.jsx
 * HOSP-2a — a walk-in, phone or staff booking. Pick dates, see what is free with the price and the deposit due,
 * see rooms that will be ready soon (today only), then enter the guest. Money is not collected here yet.
 */
import { useCallback, useEffect, useState } from 'react'
import { ds } from '../../utils/ds'
import { card, lab, inp, btnP, btnG, disabled, errBox, nairaShort } from '../inventory/stockUi'
import {
  getAvailability, createReservation, hospError, hospErrorField, toNaira, isoToday, addDays, niceDay,
} from '../../services/hospitality.service'

const grid = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10, alignItems: 'end' }
const timeOf = (iso) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })

export default function BookingForm({ property, prefill, onBooked }) {
  const today = isoToday()
  const [ci, setCi] = useState(prefill?.check_in || today)
  const [co, setCo] = useState(prefill?.check_out || addDays(prefill?.check_in || today, 1))
  const [av, setAv] = useState(null)
  const [pick, setPick] = useState(null)   // { typeId, unitId|null }
  const [guest, setGuest] = useState({ guest_name: '', guest_phone: '', guest_email: '', adults: 1, children: 0, notes: '', source: 'walk_in', check_in_now: false, id_type: '', id_number: '' })
  const [err, setErr] = useState('')
  const [field, setField] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback((keepErr = false) => {
    if (!ci || !co || co <= ci) { setAv(null); return }
    if (!keepErr) setErr('')
    getAvailability(property.id, ci, co).then(setAv).catch((e) => { setAv(null); setErr(hospError(e)) })
  }, [property.id, ci, co])
  useEffect(() => { load() }, [load])

  const setG = (k, v) => setGuest((g) => ({ ...g, [k]: v }))
  const chosen = av?.types.find((t) => t.unit_type_id === pick?.typeId)
  const chosenUnit = chosen?.units.find((u) => u.id === pick?.unitId)
  const guests = (Number(guest.adults) || 0) + (Number(guest.children) || 0)
  const tooMany = !!chosen && guests > Number(chosen.max_guests || 0)
  const canCheckInNow = ci === today && (pick?.unitId ? chosenUnit?.state === 'ready' : (chosen?.available || 0) > 0)

  const submit = async () => {
    setBusy(true); setErr(''); setField('')
    try {
      const r = await createReservation(property.id, {
        unit_type_id: pick.typeId, unit_id: pick.unitId || null, check_in: ci, check_out: co,
        adults: Number(guest.adults) || 1, children: Number(guest.children) || 0,
        guest_name: guest.guest_name.trim(), guest_phone: guest.guest_phone.trim() || null, guest_email: guest.guest_email.trim() || null,
        notes: guest.notes.trim() || null, source: guest.source,
        check_in_now: !!(guest.check_in_now && canCheckInNow),
        id_type: guest.id_type.trim() || null, id_number: guest.id_number.trim() || null,
      })
      onBooked(r)
    } catch (e) { setErr(hospError(e, 'Could not save the booking.')); setField(hospErrorField(e) || ''); load(true); window.scrollTo({ top: 0, behavior: 'smooth' }) } finally { setBusy(false) }
  }

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      {err && <div style={errBox} role="alert">{err}</div>}
      <section style={card} aria-label="Dates">
        <div style={grid}>
          <div><label style={lab} htmlFor="bk-ci">Check-in</label>
            <input id="bk-ci" style={inp} type="date" min={today} value={ci} onChange={(e) => { setCi(e.target.value); if (co <= e.target.value) setCo(addDays(e.target.value, 1)); setPick(null) }} /></div>
          <div><label style={lab} htmlFor="bk-co">Check-out</label>
            <input id="bk-co" style={inp} type="date" min={addDays(ci, 1)} value={co} onChange={(e) => { setCo(e.target.value); setPick(null) }} /></div>
          <div style={{ color: ds.dark, fontWeight: 600, minHeight: 42, display: 'flex', alignItems: 'center' }}>{av ? `${av.nights} night${av.nights === 1 ? '' : 's'}` : ''}</div>
        </div>
      </section>

      {av && (
        <section style={card} aria-label="Available rooms">
          <h3 style={{ margin: '0 0 12px', fontSize: 16, color: ds.dark }}>Rooms for {niceDay(ci)} to {niceDay(co)}</h3>
          {av.types.length === 0 && <p style={{ color: ds.gray, margin: 0 }}>No room types yet. Add some under Hotel &amp; Shortlets › Rooms and prices.</p>}
          {av.types.map((t) => {
            const sel = pick?.typeId === t.unit_type_id
            const sold = t.units.length === 0
            return (
              <div key={t.unit_type_id} style={{ padding: '12px 0', borderTop: `1px solid ${ds.border}` }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
                  <div>
                    <strong style={{ color: ds.dark }}>{t.name}</strong>
                    <span style={{ color: ds.gray, fontSize: 13.5 }}> · sleeps {t.max_guests} · {nairaShort(toNaira(t.avg_rate_kobo))} a night</span>
                    <div style={{ fontSize: 14, color: ds.dark }}>
                      Total {nairaShort(toNaira(t.total_kobo))}{t.deposit_due_kobo > 0 ? ` · deposit due ${nairaShort(toNaira(t.deposit_due_kobo))}` : ''}
                    </div>
                  </div>
                  {sold
                    ? <div style={{ fontSize: 14, color: ds.gray }}>
                      Sold out{t.next_available ? <> · next free from <button type="button" style={{ ...btnG, minHeight: 34, marginLeft: 6 }} onClick={() => { setCi(t.next_available); setCo(addDays(t.next_available, av.nights)); setPick(null) }}>{niceDay(t.next_available)}</button></> : ' · nothing free in the next two weeks'}
                    </div>
                    : <button type="button" style={sel && !pick.unitId ? btnP : btnG} onClick={() => setPick({ typeId: t.unit_type_id, unitId: null })}>
                      {sel && !pick.unitId ? 'Selected (any room)' : 'Book any room'}
                    </button>}
                </div>
                {!sold && (
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
                    {t.units.map((u) => (
                      <button key={u.id} type="button" onClick={() => setPick({ typeId: t.unit_type_id, unitId: u.id })}
                        title={u.state === 'soon' ? `${u.why}, about ${timeOf(u.ready_at)}` : 'Ready'}
                        style={{ ...(pick?.unitId === u.id ? btnP : btnG), minHeight: 36, padding: '0 12px', opacity: u.state === 'soon' ? 0.85 : 1 }}>
                        {u.number}{u.state === 'soon' ? ` · ready ~${timeOf(u.ready_at)}` : ''}
                      </button>))}
                  </div>)}
              </div>)
          })}
          {av.available_soon.length > 0 && (
            <p style={{ margin: '12px 0 0', color: ds.gray, fontSize: 13.5 }}>
              “Ready ~” times are estimates until the room is cleaned. Booking a room that isn’t ready is fine; check the guest in once it is.
            </p>)}
        </section>
      )}

      {pick && chosen && (
        <section style={card} aria-label="Guest">
          <h3 style={{ margin: '0 0 12px', fontSize: 16, color: ds.dark }}>Guest · {chosen.name}{chosenUnit ? ` · room ${chosenUnit.number}` : ''}</h3>
          <div style={grid}>
            <div><label style={lab} htmlFor="gs-n">Guest name</label>
              <input id="gs-n" style={{ ...inp, ...(field === 'guest_name' ? { borderColor: '#C53030' } : {}) }} maxLength={120} value={guest.guest_name} onChange={(e) => setG('guest_name', e.target.value)} /></div>
            <div><label style={lab} htmlFor="gs-p">Phone</label>
              <input id="gs-p" style={inp} inputMode="tel" maxLength={40} value={guest.guest_phone} onChange={(e) => setG('guest_phone', e.target.value)} /></div>
            <div><label style={lab} htmlFor="gs-e">Email (optional)</label>
              <input id="gs-e" style={inp} type="email" maxLength={200} value={guest.guest_email} onChange={(e) => setG('guest_email', e.target.value)} /></div>
            <div><label style={lab} htmlFor="gs-a">Adults</label>
              <input id="gs-a" style={{ ...inp, ...(tooMany || field === 'adults' ? { borderColor: '#C53030' } : {}) }} type="number" min="1" max="50" value={guest.adults} onChange={(e) => setG('adults', e.target.value)} /></div>
            <div><label style={lab} htmlFor="gs-c">Children</label>
              <input id="gs-c" style={inp} type="number" min="0" max="50" value={guest.children} onChange={(e) => setG('children', e.target.value)} /></div>
            <div><label style={lab} htmlFor="gs-s">How did they book</label>
              <select id="gs-s" style={inp} value={guest.source} onChange={(e) => setG('source', e.target.value)}>
                <option value="walk_in">Walk-in</option><option value="phone">Phone or WhatsApp</option><option value="staff">Other</option></select></div>
            <div style={{ gridColumn: '1 / -1' }}><label style={lab} htmlFor="gs-t">Notes (optional)</label>
              <input id="gs-t" style={inp} maxLength={2000} value={guest.notes} onChange={(e) => setG('notes', e.target.value)} /></div>
          </div>
          {tooMany && <p role="alert" style={{ margin: '8px 0 0', color: '#C53030', fontSize: 14 }}>{chosen.name} sleeps up to {chosen.max_guests}. Reduce the number of guests or pick a bigger room type.</p>}
          {canCheckInNow && (
            <label style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 42, marginTop: 8, color: ds.dark }}>
              <input type="checkbox" checked={guest.check_in_now} onChange={(e) => setG('check_in_now', e.target.checked)} />Check them in now
            </label>)}
          {guest.check_in_now && canCheckInNow && (
            <div style={{ ...grid, marginTop: 4 }}>
              <div><label style={lab} htmlFor="gs-it">ID type (if required)</label>
                <input id="gs-it" style={inp} maxLength={40} placeholder="Passport, NIN, driver's licence…" value={guest.id_type} onChange={(e) => setG('id_type', e.target.value)} /></div>
              <div><label style={lab} htmlFor="gs-in">ID number</label>
                <input id="gs-in" style={{ ...inp, ...(field === 'id_number' ? { borderColor: '#C53030' } : {}) }} maxLength={60} value={guest.id_number} onChange={(e) => setG('id_number', e.target.value)} /></div>
            </div>)}
          <div style={{ marginTop: 14 }}>
            <button type="button" style={disabled(btnP, busy || !guest.guest_name.trim() || tooMany)} disabled={busy || !guest.guest_name.trim() || tooMany} onClick={submit}>
              {busy ? 'Saving…' : guest.check_in_now && canCheckInNow ? 'Book and check in' : 'Save booking'}
            </button>
          </div>
        </section>
      )}
    </div>
  )
}

/**
 * frontend/src/modules/hospitality/ShortStayForm.jsx
 * SHORT-STAY-2 — New booking › Short stay: plan, when, a vacant room, the guest (all optional) and payment, on one screen.
 * The server says which rooms are vacant for the whole time and why the others are not offered.
 */
import { dueFor, wayIssue, wayBody, EMPTY_WAY } from './cautionLogic'   // CAUTION-1
import { PayWay } from './CautionUi'
import { getCautionRules } from '../../services/hospitality.service'
import IdTypeSelect from './IdTypeSelect'
import { useCallback, useEffect, useState } from 'react'
import { autoPrint } from '../invoices/printSlip'   // PRINT-AUTO-1
import { ds } from '../../utils/ds'
import { useIsMobile } from '../../hooks/useIsMobile'
import Loading from '../../components/Loading'
import { card, lab, inp, btnP, disabled, errBox, nairaShort } from '../inventory/stockUi'
import { getShortStayRooms, createShortStay, takePayment, getPaymentAccounts, hospError, isoToday, addDays, toNaira } from '../../services/hospitality.service'
import { planLength, lowestPrice, endsAt, clockText, dayText, whenText } from './shortStayLogic'

const money = (kobo) => nairaShort(toNaira(kobo))
const head = { fontSize: 12, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', color: ds.gray, marginBottom: 10 }
const pill = (on) => ({ minHeight: 42, padding: '0 16px', borderRadius: 999, border: `1.5px solid ${on ? '#2467E3' : ds.border}`, background: on ? '#2467E3' : '#fff', color: on ? '#fff' : ds.dark, fontWeight: 700, fontSize: 14, fontFamily: 'inherit', cursor: 'pointer' })
const PAY = [['cash', 'Cash'], ['bank_transfer', 'Transfer'], ['pos', 'POS'], ['', 'Pay when leaving']]

export default function ShortStayForm({ property, plans, settings, onBooked, prefill }) {
  const phone = useIsMobile()
  const [planId, setPlanId] = useState(plans[0]?.id || '')
  const [hours, setHours] = useState('')
  const [later, setLater] = useState(false)
  const [day, setDay] = useState(isoToday())
  const [time, setTime] = useState('')
  const [av, setAv] = useState(null)
  const [unitId, setUnitId] = useState('')
  const [guest, setGuest] = useState(() => ({ guest_name: prefill?.guest?.guest_name || '', guest_phone: prefill?.guest?.guest_phone || '', id_type: prefill?.guest?.id_type || '', id_number: prefill?.guest?.id_number || '' }))
  const [method, setMethod] = useState(null)   // PAY-CHOICE-1: null = not chosen yet, '' = pay when leaving
  const [account, setAccount] = useState('')
  const [reference, setReference] = useState('')
  const [accts, setAccts] = useState([])
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [showOff, setShowOff] = useState(false)     // rooms not offered are folded away

  const plan = plans.find((p) => p.id === planId) || plans[0]
  const n = plan.mode === 'per_hour' ? Math.min(plan.max_hours, Math.max(plan.min_hours, Number(hours) || plan.min_hours)) : plan.hours
  const timeReady = !later || (!!day && !!time)

  const load = useCallback(() => {
    if (!timeReady) { setAv(null); return }
    getShortStayRooms(property.id, { plan_id: plan.id, ...(plan.mode === 'per_hour' ? { hours: n } : {}), ...(later ? { date: day, start_time: time } : {}) })
      .then((x) => { setAv(x); setUnitId((cur) => (x.rooms.some((r) => r.unit_id === cur) ? cur : '')) })
      .catch((e) => { setAv(null); setErr(hospError(e)) })
  }, [property.id, plan.id, plan.mode, n, later, day, time, timeReady])
  useEffect(() => { setErr(''); load() }, [load])
  useEffect(() => { getPaymentAccounts(property.id, true).then(setAccts).catch(() => setAccts([])) }, [property.id])

  const room = av?.rooms.find((r) => r.unit_id === unitId)
  // CAUTION-1: the refundable damage deposit
  const [cdRules, setCdRules] = useState(null)
  const [cdWay, setCdWay] = useState(EMPTY_WAY)
  const [cdNow, setCdNow] = useState(false)
  useEffect(() => { getCautionRules(property.id).then(setCdRules).catch(() => setCdRules(null)) }, [property.id])
  const cdDue = room ? dueFor(cdRules, room.unit_type_id, true) : 0
  const [cdSep, setCdSep] = useState(false)          // CAUTION-2: deposit paid a different way from the room
  const total = room ? Number(room.total_kobo) : null
  const acctKind = method === 'pos' ? 'pos' : method === 'bank_transfer' ? 'bank' : null
  const acctOpts = acctKind ? accts.filter((a) => a.kind === acctKind) : []
  const acctId = acctOpts.length === 1 ? acctOpts[0].id : account
  const checkIn = !later && room?.state === 'ready'
  const end = av?.end_at ? new Date(av.end_at) : endsAt(n, later ? day : null, later ? time : null)
  const start = av?.start_at ? new Date(av.start_at) : (later && time ? new Date(`${day}T${time}:00`) : new Date())
  const cdTake = cdDue > 0 && (checkIn || cdNow)
  const cdShared = cdTake && !cdSep && method !== ''
  const cdUsed = cdShared ? { method: method || '', account: acctId || '', reference } : cdWay
  const collect = (method ? total || 0 : 0) + (cdTake ? cdDue : 0)
  const why = !timeReady ? 'Choose the start time.' : !room ? 'Choose a room.' : total > 0 && method === null ? 'Choose how the guest is paying.' : acctOpts.length && !acctId ? (acctKind === 'pos' ? 'Choose the POS terminal.' : 'Choose the bank account.')
    : checkIn && settings.ss_require_id && !(guest.id_type.trim() && guest.id_number.trim()) ? 'Enter the guest’s ID.'
      : cdTake ? wayIssue(cdUsed, accts) : ''

  const submit = async () => {
    if (why || busy) return
    setBusy(true); setErr('')
    try {
      const made = await createShortStay(property.id, {
        plan_id: plan.id, unit_id: room.unit_id, ...(plan.mode === 'per_hour' ? { hours: n } : {}), ...(later ? { date: day, start_time: time } : {}),
        guest_name: guest.guest_name.trim() || null, guest_phone: guest.guest_phone.trim() || null,
        id_type: guest.id_type.trim() || null, id_number: guest.id_number.trim() || null, check_in_now: checkIn,
        ...(cdTake ? { caution: wayBody(cdUsed, accts) } : {}),
      })
      let warning = ''
      if (method && total > 0) {
        try { const got = await takePayment(made.id, { amount_kobo: total, method, reference: reference.trim() || null, payment_account_id: acctId || null, advance: false }); autoPrint(got?.receipt?.id) }
        catch (e) { warning = `The booking is saved but the payment was not recorded: ${hospError(e)}` }
      }
      onBooked(made, warning)
    } catch (e) {
      setErr(!e?.response ? 'No connection to Opsra. The booking may not have been saved. Check Front desk before you try again.' : hospError(e, 'Could not save the short stay.'))
      load()
    } finally { setBusy(false) }
  }

  const summaryRow = (a, b) => <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}><span style={{ color: ds.gray }}>{a}</span><b style={{ color: ds.dark, textAlign: 'right' }}>{b}</b></div>

  return (
    <div style={{ display: 'grid', gridTemplateColumns: phone ? 'minmax(0, 1fr)' : 'minmax(0, 1fr) 350px', gap: 20, alignItems: 'start' }}>
      <div style={{ display: 'grid', gap: 14, minWidth: 0 }}>
        <section style={card} aria-label="Plan">
          <div style={head}>1 · Choose a plan</div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            {plans.map((p) => { const on = p.id === plan.id, low = lowestPrice(p); return (
              <button key={p.id} type="button" aria-pressed={on} onClick={() => { setPlanId(p.id); setHours('') }} style={{ flex: '1 1 180px', textAlign: 'left', border: `2px solid ${on ? '#2467E3' : ds.border}`, background: on ? '#E4EDFD' : '#fff', borderRadius: 14, padding: '12px 14px', cursor: 'pointer', fontFamily: 'inherit' }}>
                <div style={{ fontWeight: 800, color: ds.dark }}>{p.name}</div>
                <div style={{ color: ds.gray, fontSize: 13.5 }}>{planLength(p)}{low !== null ? ` · from ${money(low)}${p.mode === 'per_hour' ? ' an hour' : ''}` : ''}</div>
              </button>) })}
          </div>
          {plan.mode === 'per_hour' && (
            <div style={{ maxWidth: 200, marginTop: 12 }}><label style={lab} htmlFor="sf-h">How many hours</label>
              <select id="sf-h" style={inp} value={n} onChange={(e) => setHours(e.target.value)}>
                {Array.from({ length: plan.max_hours - plan.min_hours + 1 }, (_, i) => plan.min_hours + i).map((x) => <option key={x} value={x}>{x}</option>)}</select></div>)}
        </section>

        <section style={card} aria-label="When">
          <div style={head}>2 · When</div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <button type="button" aria-pressed={!later} style={pill(!later)} onClick={() => setLater(false)}>Start now</button>
            <button type="button" aria-pressed={later} style={pill(later)} onClick={() => setLater(true)}>Start later</button>
            {later && <><input type="date" aria-label="Start date" style={{ ...inp, width: 170 }} min={isoToday()} max={addDays(isoToday(), 30)} value={day} onChange={(e) => setDay(e.target.value)} />
              <input type="time" aria-label="Start time" style={{ ...inp, width: 130 }} value={time} onChange={(e) => setTime(e.target.value)} /></>}
            {timeReady && <span style={{ marginLeft: 'auto', color: ds.dark, fontSize: 14.5 }}>Ends <b>{clockText(end)}</b> · {dayText(end)}</span>}
          </div>
        </section>

        <section style={card} aria-label="Room">
          <div style={head}>3 · Choose a room</div>
          {!av && !err && timeReady && <div style={{ color: ds.gray }}><Loading list /></div>}
          {av && !av.rooms.length && <p style={{ color: ds.dark, margin: '0 0 8px', fontWeight: 600 }}>No room is vacant for the whole of that time.</p>}
          {av && av.rooms.length > 0 && (
            <div style={{ display: 'grid', gridTemplateColumns: `repeat(auto-fill, minmax(${phone ? 130 : 160}px, 1fr))`, gap: 8, maxHeight: 290, overflowY: 'auto', padding: 2 }}>
              {av.rooms.map((r) => { const on = r.unit_id === unitId; return (
                <button key={r.unit_id} type="button" aria-pressed={on} onClick={() => setUnitId(r.unit_id)} style={{ display: 'grid', gap: 2, alignContent: 'start', textAlign: 'left', border: `2px solid ${on ? '#2467E3' : ds.border}`, background: on ? '#E4EDFD' : '#fff', borderRadius: 12, padding: '8px 10px', cursor: 'pointer', fontFamily: 'inherit', minWidth: 0 }}>
                  <b style={{ fontSize: 15.5, color: ds.dark }}>Room {r.number}</b>
                  <span style={{ fontSize: 12.5, color: ds.gray, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.type_name}</span>
                  <b style={{ fontSize: 14, color: ds.dark }}>{money(r.total_kobo)}</b>
                  {r.state !== 'ready' && <span style={{ fontSize: 12, fontWeight: 700, color: '#8A5A00' }}>Being cleaned</span>}
                  {r.free_until && <span style={{ fontSize: 12, color: '#136B3A' }}>Free until {whenText(r.free_until)}</span>}
                </button>) })}
            </div>)}
          {av && av.unavailable.length > 0 && (
            <div style={{ marginTop: 10 }}>
              <button type="button" aria-expanded={showOff} onClick={() => setShowOff((v) => !v)} style={{ border: 0, background: 'none', padding: '6px 0', color: '#2467E3', fontWeight: 700, fontSize: 13.5, fontFamily: 'inherit', cursor: 'pointer' }}>
                {showOff ? 'Hide' : 'Show'} {av.unavailable.length} room{av.unavailable.length === 1 ? '' : 's'} not offered</button>
              {showOff && av.unavailable.map((r) => (
                <div key={r.unit_id} style={{ fontSize: 13, color: ds.gray, padding: '4px 0' }}><b>Room {r.number}</b> · {r.type_name}: {r.why}{r.until ? ` (leaves ${whenText(r.until)})` : ''}</div>))}
            </div>)}
        </section>

        <section style={card} aria-label="Guest">
          <div style={head}>4 · Guest</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
            <div><label style={lab} htmlFor="sf-n">Name (optional)</label><input id="sf-n" style={inp} maxLength={120} value={guest.guest_name} onChange={(e) => setGuest({ ...guest, guest_name: e.target.value })} /></div>
            <div><label style={lab} htmlFor="sf-p">Phone (optional)</label><input id="sf-p" style={inp} maxLength={40} inputMode="tel" value={guest.guest_phone} onChange={(e) => setGuest({ ...guest, guest_phone: e.target.value })} /></div>
            {settings.ss_require_id && <>
              <div><label style={lab} htmlFor="sf-it">ID type</label><IdTypeSelect id="sf-it" style={inp} value={guest.id_type} onChange={(v) => setGuest({ ...guest, id_type: v })} /></div>
              <div><label style={lab} htmlFor="sf-in">ID number</label><input id="sf-in" style={inp} maxLength={60} value={guest.id_number} onChange={(e) => setGuest({ ...guest, id_number: e.target.value })} /></div>
            </>}
          </div>
        </section>
      </div>

      <aside style={{ ...card, display: 'grid', gap: 10, position: phone ? 'static' : 'sticky', top: 16 }} aria-label="Summary">
        <h2 style={{ margin: 0, fontSize: 17, color: ds.dark }}>Summary</h2>
        {summaryRow('Plan', `${plan.name} · ${n} hour${n === 1 ? '' : 's'}`)}
        {summaryRow('Room', room ? `${room.number} · ${room.type_name}` : 'Not chosen')}
        {summaryRow('Time', timeReady ? `${clockText(start)} to ${clockText(end)}` : 'Not chosen')}
        {settings.ss_extra_hour_kobo > 0 && summaryRow('Extra hour', money(settings.ss_extra_hour_kobo))}
        <div style={{ borderTop: `1px solid ${ds.border}`, paddingTop: 10, display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}><span style={{ fontWeight: 700 }}>To pay</span><strong style={{ fontSize: 20, color: ds.dark }}>{total === null ? '—' : money(total)}</strong></div>
        {cdDue > 0 && (
          <div style={{ display: 'grid', gap: 8 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}><span style={{ fontWeight: 700 }}>Caution deposit (refundable)</span><strong>{money(cdDue)}</strong></div>
            {!checkIn && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>{[[true, 'Collect now'], [false, 'Collect at check-in']].map(([v, text]) => <button key={text} type="button" aria-pressed={cdNow === v} style={pill(cdNow === v)} onClick={() => setCdNow(v)}>{text}</button>)}</div>}
            {cdTake && total !== null && <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', borderTop: `1px solid ${ds.border}`, paddingTop: 8 }}><span style={{ fontWeight: 700 }}>To collect now</span><strong style={{ fontSize: 20, color: ds.dark }}>{money(collect)}</strong></div>}
          </div>)}
        <div style={head}>How is the guest paying?</div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>{PAY.map(([k, label]) => <button key={label} type="button" aria-pressed={method === k} style={pill(method === k)} onClick={() => { setMethod(k); setAccount('') }}>{label}</button>)}</div>
        {acctOpts.length > 1 && <div><label style={lab} htmlFor="sf-a">{acctKind === 'pos' ? 'POS terminal' : 'Bank account'}</label>
          <select id="sf-a" style={inp} value={account} onChange={(e) => setAccount(e.target.value)}><option value="">Choose</option>{acctOpts.map((a) => <option key={a.id} value={a.id}>{a.label || a.name || a.bank_name}</option>)}</select></div>}
        {method && method !== 'cash' && <div><label style={lab} htmlFor="sf-ref">Reference (optional)</label><input id="sf-ref" style={inp} maxLength={120} value={reference} onChange={(e) => setReference(e.target.value)} /></div>}
        {cdTake && !cdShared && (method === '' || cdSep) && <div style={{ display: 'grid', gap: 8, borderTop: `1px solid ${ds.border}`, paddingTop: 10 }}>
          <span style={lab}>How the {money(cdDue)} deposit is paid</span><PayWay value={cdWay} onChange={setCdWay} accts={accts} id="sf-cd" /></div>}
        {cdTake && method !== '' && <button type="button" style={{ border: 0, background: 'none', padding: 0, color: '#2467E3', fontWeight: 700, fontSize: 13.5, textDecoration: 'underline', cursor: 'pointer', fontFamily: 'inherit', justifySelf: 'start' }} onClick={() => setCdSep(!cdSep)}>{cdSep ? 'Pay both the same way' : 'The guest pays the deposit a different way'}</button>}
        {err && <div style={errBox} role="alert">{err}</div>}
        {why && <div style={{ color: ds.gray, fontSize: 13.5 }}>{why}</div>}
        <button type="button" style={{ ...disabled(btnP, !!why || busy), minHeight: 50, justifyContent: 'center' }} disabled={!!why || busy} onClick={submit}>
          {busy ? 'Saving…' : `${checkIn ? 'Start short stay' : 'Book short stay'}${total !== null && collect > 0 ? ` · take ${money(collect)}` : ''}`}</button>
        {room && !checkIn && !later && <div style={{ color: '#8A5A00', fontSize: 13 }}>The room is still being cleaned. This books it; check the guest in once it is ready.</div>}
      </aside>
    </div>
  )
}

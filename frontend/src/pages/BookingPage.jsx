/**
 * frontend/src/pages/BookingPage.jsx
 * BOOKING-1 — public booking page at /b/:token (no login). The token names one lead and one business.
 * Times show in the visitor's own timezone.
 * BOOKING-SVC-SWITCH — when the business has several services (e.g. 1-hour and 40-minute consultations), the visitor picks one here.
 * BOOKING-UI-C — Opsra blue look: blue band with the service and price, week strip / month calendar, dark summary card.
 */
import { useEffect, useState, useCallback } from 'react'
import { fmtFull } from '../modules/booking/SlotPicker'
import CalendarPicker from '../modules/booking/CalendarPicker'
import { fmtDuration } from '../utils/bookingCalendar'
import { getLink, getLinkSlots, linkBook, linkReschedule, linkCancel, linkVerifyPayment, apiError } from '../services/booking.service'
import '../modules/booking/booking.css'

const MEDIUM = { virtual: 'Online', in_person: 'In person', phone: 'Phone call' }
const ymd = (d) => d.toISOString().slice(0, 10)
const money = (amt, cur) => { try { return new Intl.NumberFormat('en-NG', { style: 'currency', currency: cur || 'NGN', minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(Number(amt) || 0) } catch { return `${cur || ''} ${amt}` } }
// BOOKING-UI-C: the line under the price, from the service's refund rule
const payNote = (dep, cutoff) => {
  if (!dep) return ''
  if (dep.refund_rule === 'never') return 'Paid when you book. No refunds.'
  if (dep.refund_rule === 'always') return 'Paid when you book. Refunded if you cancel.'
  return cutoff > 0 ? `Paid when you book. Refunded if you cancel at least ${cutoff} hours before.` : 'Paid when you book.'
}

export default function BookingPage({ token }) {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  const [info, setInfo] = useState(null)
  const [slots, setSlots] = useState([])
  const [picked, setPicked] = useState(null)
  const [staffId, setStaffId] = useState('')      // BOOKING-2D: person chosen by the visitor ('' = anyone)
  const [serviceId, setServiceId] = useState('')  // BOOKING-SVC-SWITCH: '' = the link's own service
  const [mode, setMode] = useState('pick')       // pick | reschedule | done | cancelled
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(null)
  const [fatal, setFatal] = useState(null)
  const [confirmCancel, setConfirmCancel] = useState(false)
  const [payment, setPayment] = useState(null)    // BOOKING-3A: deposit hold, if the service asks for one
  const [payMsg, setPayMsg] = useState(null)

  useEffect(() => { document.title = 'Book a time'; }, [])

  const loadSlots = useCallback(async (who = staffId, sid = '') => {
    const from = new Date()
    const to = new Date(Date.now() + 29 * 86400000)
    try {
      const r = await getLinkSlots(token, ymd(from), ymd(to), who, sid)
      setSlots(r.data?.slots || [])
    } catch (e) { setErr(apiError(e, 'Could not load times.')) }
  }, [token, staffId])

  useEffect(() => {
    getLink(token)
      .then(async (r) => {
        setInfo(r.data); setPayment(r.data.payment || null); loadSlots()
        if (r.data.booking && r.data.payment?.status === 'pending' && new URLSearchParams(window.location.search).get('paid')) {
          try { const v = await linkVerifyPayment(token); setInfo((i) => ({ ...i, booking: v.data.booking })); setPayment(v.data.payment || null) } catch { /* the page still shows the pay button */ }
        }
      })
      .catch((e) => setFatal(apiError(e, 'This link is not available.')))
  }, [token, loadSlots])

  if (fatal) return <Shell><h1>Link not available</h1><p className="bk-sub">{fatal}</p></Shell>
  if (!info) return <Shell><p className="bk-sub">Loading…</p></Shell>

  const label = info.label || 'booking'
  const booking = info.booking
  const hasBooking = !!booking && mode !== 'cancelled'
  // BOOKING-SVC-SWITCH: an existing booking keeps its service; otherwise the visitor's pick, else the link's own
  const choices = hasBooking ? [] : (info.services || [])
  const chosen = choices.find((x) => x.id === serviceId) || null
  const svc = chosen || info.service || {}
  const svcDeposit = chosen ? chosen.deposit : info.deposit

  const doBook = async () => {
    setBusy(true); setErr(null)
    try {
      const r = await (mode === 'reschedule' ? linkReschedule(token, { start: picked }) : linkBook(token, { start: picked, timezone: tz, ...(staffId ? { staff_id: staffId } : {}), ...(chosen ? { service_id: chosen.id } : {}) }))
      setInfo({ ...info, booking: r.data.booking }); setPayment(r.data.payment || null)
      setMode('done'); setPicked(null)
    } catch (e) {
      setErr(apiError(e))
      if (e?.response?.status === 409) { setPicked(null); loadSlots(staffId, serviceId) }
    } finally { setBusy(false) }
  }

  const checkPayment = async () => {
    setBusy(true); setPayMsg(null)
    try {
      const v = await linkVerifyPayment(token)
      setInfo((i) => ({ ...i, booking: v.data.booking })); setPayment(v.data.payment || null)
      if (v.data.payment?.status === 'pending') setPayMsg('We have not seen your payment yet. If you just paid, give it a minute and check again.')
    } catch (e) { setPayMsg(apiError(e)) } finally { setBusy(false) }
  }

  const payPending = !!payment && payment.status === 'pending' && booking?.status === 'pending_assignment'
  const payBox = payPending && (
    <div role="status" style={{ background: '#FFF8E6', border: '1px solid #F6D58A', borderRadius: 10, padding: 14, margin: '0 0 16px' }}>
      <p style={{ margin: '0 0 6px', fontWeight: 700 }}>Pay <span className="bk-money">{money(payment.amount, payment.currency)}</span> to secure this time</p>
      <p className="bk-tz" style={{ margin: '0 0 10px' }}>We are holding it until {fmtFull(payment.hold_expires_at, tz)}.</p>
      <div className="bk-actions">
        <a className="bk-btn" href={payment.pay_url} target={payment.method === 'external' ? '_blank' : '_self'} rel="noopener noreferrer">Pay now</a>
        <button className="bk-btn bk-btn-ghost" disabled={busy} onClick={checkPayment}>{busy ? 'Checking…' : "I've paid"}</button>
      </div>
      {payMsg && <p className="bk-tz" style={{ marginTop: 8 }}>{payMsg}</p>}
    </div>
  )

  const doCancel = async () => {
    setBusy(true); setErr(null)
    try { await linkCancel(token, {}); setInfo({ ...info, booking: null }); setMode('cancelled') }
    catch (e) { setErr(apiError(e)) }
    finally { setBusy(false); setConfirmCancel(false) }
  }

  const dur = fmtDuration(svc.duration_minutes)
  // skip the length when the service name already says it, e.g. "Strategy consultation (1 hour)"
  const meta = [svc.name, dur && !(svc.name || '').toLowerCase().includes(dur) && dur, svc.medium && (MEDIUM[svc.medium] || svc.medium)].filter(Boolean)
  const title = hasBooking && mode !== 'reschedule' ? `your ${label}` : `book your ${label}`
  const band = (
    <header className="bk-band">
      <div className="bk-brand"><span className="bk-mark" aria-hidden="true">{(info.business || 'B').trim().charAt(0).toUpperCase()}</span>{info.business}</div>
      <h1>{info.first_name ? `Hi ${info.first_name}, ${title}` : title.charAt(0).toUpperCase() + title.slice(1)}</h1>
      <p className="bk-band-meta">
        {meta.join(' · ')}
        {svcDeposit && <>{meta.length ? ' · ' : ''}<b className="bk-money">{money(svcDeposit.amount, svcDeposit.currency)}</b></>}
      </p>
      {svc.location_text && <p className="bk-band-loc">{svc.location_text}</p>}
    </header>
  )

  if (mode === 'done' && booking) {
    return (
      <Shell>
        <div className="bk-done">
          <div className="bk-tick" aria-hidden="true">{payPending ? '…' : '✓'}</div>
          <h1>{booking.status === 'confirmed' ? "You're booked" : payPending ? 'Almost there' : 'Request received'}</h1>
          <p className="bk-sub">{fmtFull(booking.scheduled_at, tz)}</p>
          {payBox}
          {!payPending && <p className="bk-sub">{booking.status === 'confirmed' ? 'We have sent a confirmation to your WhatsApp.' : "We'll confirm on WhatsApp shortly."}</p>}
          <div className="bk-actions"><button className="bk-btn bk-btn-ghost" onClick={() => setMode('pick')}>Change or cancel</button></div>
        </div>
      </Shell>
    )
  }

  if (mode === 'cancelled') {
    return (
      <Shell>
        <div className="bk-done"><h1>Booking cancelled</h1><p className="bk-sub">You can pick a new time any time.</p>
          <div className="bk-actions"><button className="bk-btn" onClick={() => { setMode('pick'); loadSlots(staffId, serviceId) }}>Pick a new time</button></div></div>
      </Shell>
    )
  }

  if (hasBooking && mode === 'pick') {
    return (
      <Shell band={band}>
        {payBox}
        <p className="bk-sec">Your time</p>
        <p style={{ fontSize: 18, fontWeight: 700, margin: '0 0 4px' }}>{fmtFull(booking.scheduled_at, tz)}</p>
        <p className="bk-tz">Shown in your timezone ({tz})</p>
        {err && <p className="bk-err" role="alert">{err}</p>}
        {!confirmCancel ? (
          <div className="bk-actions">
            <button className="bk-btn" onClick={() => { setMode('reschedule'); setErr(null) }}>Change time</button>
            <button className="bk-btn bk-btn-danger" onClick={() => setConfirmCancel(true)}>Cancel booking</button>
          </div>
        ) : (
          <div className="bk-actions">
            <button className="bk-btn bk-btn-danger" disabled={busy} onClick={doCancel}>{busy ? 'Cancelling…' : 'Yes, cancel it'}</button>
            <button className="bk-btn bk-btn-ghost" onClick={() => setConfirmCancel(false)}>Keep it</button>
          </div>
        )}
        {info.cancel_cutoff_hours > 0 && <p className="bk-tz">Changes are allowed up to {info.cancel_cutoff_hours} hours before.</p>}
      </Shell>
    )
  }

  const deposit = mode !== 'reschedule' ? svcDeposit : null
  const sameLength = new Set(choices.map((x) => x.duration_minutes)).size < choices.length
  return (
    <Shell wide band={band}>
      {choices.length > 1 && (
        <div className="bk-svc" role="group" aria-label="Choose a service">
          {choices.map((x) => (
            <button key={x.id} type="button" aria-pressed={x.id === svc.id}
              onClick={() => { if (x.id === svc.id) return; setServiceId(x.id); setPicked(null); setSlots([]); loadSlots(staffId, x.id) }}>
              <b>{(!sameLength && fmtDuration(x.duration_minutes)) || x.name}</b>
              <span className="bk-money">{x.deposit ? money(x.deposit.amount, x.deposit.currency) : 'Free'}</span>
            </button>
          ))}
        </div>
      )}
      {mode !== 'reschedule' && (info.staff || []).length > 0 && (
        <div className="bk-who">
          <label htmlFor="bk-who">Who would you like to see?</label>
          <select id="bk-who" value={staffId}
            onChange={(e) => { setStaffId(e.target.value); setPicked(null); loadSlots(e.target.value, serviceId) }}>
            <option value="">Anyone available</option>
            {info.staff.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        </div>
      )}
      <CalendarPicker slots={slots} tz={tz} value={picked} onChange={setPicked} />
      {err && <p className="bk-err" role="alert">{err}</p>}
      <div className="bk-bar">
        <div className="bk-bar-sum">
          <small>{mode === 'reschedule' ? 'YOUR NEW TIME' : 'YOUR BOOKING'}</small>
          <b>{picked ? fmtFull(picked, tz) : 'Choose a day and time'}</b>
          {deposit && <span className="bk-bar-note">{payNote(deposit, info.cancel_cutoff_hours)}</span>}
        </div>
        {deposit && <div className="bk-bar-price bk-money">{money(deposit.amount, deposit.currency)}</div>}
        <div className="bk-bar-acts">
          {mode === 'reschedule' && <button className="bk-btn bk-btn-ghost" onClick={() => { setMode('pick'); setPicked(null) }}>Back</button>}
          <button className="bk-btn" disabled={!picked || busy} onClick={doBook}>
            {busy ? 'Saving…' : !picked ? 'Choose a time' : deposit ? 'Continue to payment' : mode === 'reschedule' ? 'Confirm new time' : 'Confirm booking'}
          </button>
        </div>
      </div>
      <p className="bk-tz-line">Times are shown in your timezone ({tz}).</p>
    </Shell>
  )
}

function Shell({ children, wide, band }) {
  return <main className="bk-page"><div className={`bk-card${wide ? ' bk-wide' : ''}`}>{band}<div className="bk-body">{children}</div></div></main>
}

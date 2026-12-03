/**
 * frontend/src/pages/StayPage.jsx
 * HOSP-3 - the public booking page for a hotel or shortlet at /stay/:slug (no login), and the guest's own booking at
 * /stay/manage/:token. Pick dates and guests -> choose a room type -> your details -> pay the deposit (or all) on Paystack.
 * Nothing here ever shows a room number. A sold-out type offers "tell me if one opens up".
 */
import { useEffect, useMemo, useState } from 'react'
import { ds } from '../utils/ds'
import { getStay, searchStay, holdStay, joinStayWaitlist, getStayBooking, cancelStayBooking, stayError } from '../services/stay.service'

const C = { dark: ds.dark, teal: ds.teal, tealDark: ds.tealDark, mint: ds.mint, border: ds.border, gray: ds.gray, red: '#B42318', redBg: '#FFF5F5', amber: '#8A5A00', amberBg: '#FFF6E0', navy: '#0F1B2D', off: '#A9B8D6' }
const font = ds.fontDm
const money = (kobo) => `₦${(Number(kobo || 0) / 100).toLocaleString('en-NG', { maximumFractionDigits: 2 })}`
const iso = (d) => d.toLocaleDateString('en-CA')
const addDays = (s, n) => { const x = new Date(`${s}T00:00:00`); x.setDate(x.getDate() + n); return iso(x) }
const nice = (s) => new Date(`${String(s).slice(0, 10)}T00:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
const card = { background: '#fff', border: `1px solid ${C.border}`, borderRadius: ds.radius.xl, padding: 18, marginBottom: 14, boxShadow: ds.cardShadow }
const lab = { display: 'block', fontSize: 13, fontWeight: 700, color: C.dark, marginBottom: 4 }
const inp = { width: '100%', boxSizing: 'border-box', minHeight: 44, padding: '0 12px', borderRadius: ds.radius.md, border: `1.5px solid ${C.border}`, fontSize: 16, fontFamily: font, background: '#fff', color: C.dark }
const btn = (off) => ({ minHeight: 46, padding: '0 20px', borderRadius: ds.radius.md, border: 'none', background: off ? C.off : C.teal, color: '#fff', fontWeight: 700, fontSize: 15, cursor: off ? 'not-allowed' : 'pointer', fontFamily: font })
const ghost = { minHeight: 44, padding: '0 16px', borderRadius: ds.radius.md, border: `1.5px solid ${C.border}`, background: '#fff', color: C.tealDark, fontWeight: 600, fontSize: 14, cursor: 'pointer', fontFamily: font }
const note = (kind) => ({ borderRadius: 10, padding: '10px 14px', marginBottom: 12, fontSize: 14, background: kind === 'err' ? C.redBg : C.amberBg, color: kind === 'err' ? C.red : C.amber, border: `1px solid ${kind === 'err' ? '#F5C2C2' : '#F0D9A0'}` })

function Shell({ title, sub, children }) {
  return (
    <div style={{ minHeight: '100vh', background: ds.light, fontFamily: font, color: C.dark }}>
      <div style={{ background: C.navy, color: '#fff', padding: '26px 16px' }}>
        <div style={{ maxWidth: 720, margin: '0 auto' }}>
          <div style={{ fontSize: 24, fontWeight: 800 }}>{title}</div>
          {sub && <div style={{ opacity: 0.85, marginTop: 4, fontSize: 14 }}>{sub}</div>}
        </div>
      </div>
      <div style={{ maxWidth: 720, margin: '0 auto', padding: 16 }}>{children}</div>
    </div>
  )
}

export default function StayPage({ slug, token }) {
  return token ? <Manage token={token} /> : <Book slug={slug} />
}

// ───────────────────────────── the booking flow ─────────────────────────────
function Book({ slug }) {
  const today = useMemo(() => iso(new Date()), [])
  const qs = new URLSearchParams(window.location.search)
  const [prop, setProp] = useState(null)
  const [fatal, setFatal] = useState(null)
  const [ci, setCi] = useState(qs.get('check_in') || addDays(today, 1))
  const [co, setCo] = useState(qs.get('check_out') || addDays(today, 2))
  const [adults, setAdults] = useState(2)
  const [children, setChildren] = useState(0)
  const [found, setFound] = useState(null)
  const [pick, setPick] = useState(null)
  const [f, setF] = useState({ name: '', phone: '', email: '', note: '', pay: 'deposit', website: '' })
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(null)
  const [waitFor, setWaitFor] = useState(null)
  const [waitDone, setWaitDone] = useState(false)

  useEffect(() => { document.title = 'Book a room' }, [])
  useEffect(() => {
    getStay(slug).then((p) => { setProp(p); document.title = `Book a room at ${p.name}` }).catch((e) => setFatal(stayError(e, 'This booking page is not available.')))
  }, [slug])
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }))

  const search = async (e) => {
    e?.preventDefault(); setErr(null); setPick(null); setWaitFor(null); setWaitDone(false)
    if (co <= ci) { setErr('Check-out must be after check-in.'); return }
    setBusy(true)
    try { setFound(await searchStay(slug, { check_in: ci, check_out: co, adults, children })) } catch (x) { setErr(stayError(x)) } finally { setBusy(false) }
  }
  const startCi = (v) => { setCi(v); if (co <= v) setCo(addDays(v, 1)) }

  const pay = async (e) => {
    e.preventDefault(); setErr(null)
    if (!f.name.trim() || !f.phone.trim() || !f.email.trim()) { setErr('Please fill in your name, phone number and email.'); return }
    setBusy(true)
    try {
      const h = await holdStay(slug, { room_type: pick.id, check_in: found.check_in, check_out: found.check_out, adults, children, name: f.name, phone: f.phone, email: f.email, note: f.note || undefined, pay: f.pay, website: f.website || undefined })
      if (h.pay_url) { window.location.assign(h.pay_url); return }
      setErr('We could not start the payment. Please try again.')
    } catch (x) {
      setErr(stayError(x))
      if (x?.response?.data?.error?.code === 'SOLD_OUT') { setPick(null); search() }
    } finally { setBusy(false) }
  }

  const wait = async (e) => {
    e.preventDefault(); setErr(null)
    if (!f.name.trim() || (!f.phone.trim() && !f.email.trim())) { setErr('Please give your name and a phone number or email.'); return }
    setBusy(true)
    try {
      await joinStayWaitlist(slug, { room_type: waitFor.id, check_in: found.check_in, check_out: found.check_out, guests: found.guests, name: f.name, phone: f.phone || undefined, email: f.email || undefined, website: f.website || undefined })
      setWaitDone(true)
    } catch (x) { setErr(stayError(x)) } finally { setBusy(false) }
  }

  if (fatal) return <Shell title="Booking page"><div style={card}>{fatal}</div></Shell>
  if (!prop) return <Shell title="Loading…"><div style={{ color: C.gray }}>One moment…</div></Shell>

  const hidden = <input type="text" tabIndex={-1} autoComplete="off" aria-hidden="true" value={f.website} onChange={set('website')} style={{ position: 'absolute', left: -9999, height: 0, width: 0, opacity: 0 }} />
  const total = pick ? pick.total_kobo : 0
  const due = f.pay === 'full' ? total : Math.min(total, pick?.deposit_kobo || 0)

  return (
    <Shell title={prop.name} sub={[prop.address, prop.city].filter(Boolean).join(', ')}>
      {prop.description && <div style={{ ...card, whiteSpace: 'pre-wrap', fontSize: 15 }}>{prop.description}</div>}
      {err && <div role="alert" style={note('err')}>{err}</div>}

      <form onSubmit={search} style={card}>
        <div style={{ fontWeight: 800, marginBottom: 10 }}>When are you staying?</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12 }}>
          <div><label style={lab} htmlFor="ci">Check-in</label><input id="ci" type="date" min={today} value={ci} onChange={(e) => startCi(e.target.value)} style={inp} /></div>
          <div><label style={lab} htmlFor="co">Check-out</label><input id="co" type="date" min={addDays(ci, 1)} value={co} onChange={(e) => setCo(e.target.value)} style={inp} /></div>
          <div><label style={lab} htmlFor="ad">Adults</label><input id="ad" type="number" min={1} max={20} value={adults} onChange={(e) => setAdults(Math.max(1, Number(e.target.value) || 1))} style={inp} /></div>
          <div><label style={lab} htmlFor="ch">Children</label><input id="ch" type="number" min={0} max={20} value={children} onChange={(e) => setChildren(Math.max(0, Number(e.target.value) || 0))} style={inp} /></div>
        </div>
        <div style={{ marginTop: 14 }}><button type="submit" disabled={busy} style={btn(busy)}>{busy && !pick ? 'Checking…' : 'See available rooms'}</button></div>
        <div style={{ color: C.gray, fontSize: 13, marginTop: 10 }}>Check-in from {prop.check_in_time}, check-out by {prop.check_out_time}.</div>
      </form>

      {found && !pick && !waitFor && (
        <div>
          <div style={{ fontWeight: 800, margin: '6px 2px 10px' }}>{nice(found.check_in)} to {nice(found.check_out)} · {found.nights} night{found.nights === 1 ? '' : 's'}</div>
          {found.types.length === 0 && <div style={card}>No rooms are set up yet. Please contact the property.</div>}
          {found.types.map((t) => (
            <div key={t.id} style={card}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 800, fontSize: 17 }}>{t.name}</div>
                  <div style={{ color: C.gray, fontSize: 13 }}>Sleeps up to {t.max_guests}</div>
                  {t.description && <div style={{ fontSize: 14, marginTop: 6 }}>{t.description}</div>}
                </div>
                <div style={{ textAlign: 'right' }}>
                  <div style={{ fontWeight: 800, fontSize: 18 }}>{money(t.total_kobo)}</div>
                  <div style={{ color: C.gray, fontSize: 13 }}>{money(t.per_night_kobo)} a night</div>
                </div>
              </div>
              <div style={{ marginTop: 12, display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                {t.available
                  ? <><button type="button" style={btn(false)} onClick={() => { setPick(t); setErr(null) }}>Book this room</button>{t.few_left && <span style={{ color: C.amber, fontWeight: 700, fontSize: 13 }}>Only a few left</span>}</>
                  : <><span style={{ color: C.red, fontWeight: 700, fontSize: 14 }}>Not available for these dates</span>
                    {t.next_available && <button type="button" style={ghost} onClick={() => { const n = Math.round((new Date(co) - new Date(ci)) / 86400000); setCi(t.next_available); setCo(addDays(t.next_available, n)); setFound(null) }}>Try from {nice(t.next_available)}</button>}
                    <button type="button" style={ghost} onClick={() => { setWaitFor(t); setErr(null) }}>Tell me if one opens up</button></>}
              </div>
            </div>
          ))}
          <div style={{ color: C.gray, fontSize: 13, margin: '4px 2px 20px' }}>{found.policy}</div>
        </div>
      )}

      {found && pick && (
        <form onSubmit={pay} style={{ ...card, position: 'relative' }}>
          {hidden}
          <div style={{ fontWeight: 800, fontSize: 17 }}>{pick.name}</div>
          <div style={{ color: C.gray, fontSize: 14, marginBottom: 12 }}>{nice(found.check_in)} to {nice(found.check_out)} · {found.nights} night{found.nights === 1 ? '' : 's'} · {money(pick.total_kobo)}</div>
          <div style={{ display: 'grid', gap: 12 }}>
            <div><label style={lab} htmlFor="nm">Your full name</label><input id="nm" value={f.name} onChange={set('name')} autoComplete="name" maxLength={120} style={inp} /></div>
            <div><label style={lab} htmlFor="ph">Phone number</label><input id="ph" type="tel" value={f.phone} onChange={set('phone')} autoComplete="tel" maxLength={40} style={inp} /></div>
            <div><label style={lab} htmlFor="em">Email (your confirmation is sent here)</label><input id="em" type="email" value={f.email} onChange={set('email')} autoComplete="email" maxLength={200} style={inp} /></div>
            <div><label style={lab} htmlFor="nt">Anything we should know? (optional)</label><textarea id="nt" value={f.note} onChange={set('note')} maxLength={500} rows={2} style={{ ...inp, padding: 10, minHeight: 64 }} /></div>
            <fieldset style={{ border: `1.5px solid ${C.border}`, borderRadius: 10, padding: 12, margin: 0 }}>
              <legend style={{ fontSize: 13, fontWeight: 700, padding: '0 6px' }}>How much do you want to pay now?</legend>
              {[['deposit', `Pay the deposit: ${money(Math.min(total, pick.deposit_kobo))}`], ['full', `Pay everything: ${money(total)}`]].map(([v, label]) => (
                <label key={v} style={{ display: 'flex', gap: 10, alignItems: 'center', minHeight: 40, fontSize: 15, cursor: 'pointer' }}>
                  <input type="radio" name="pay" checked={f.pay === v} onChange={() => setF((x) => ({ ...x, pay: v }))} /> {label}
                </label>
              ))}
            </fieldset>
          </div>
          <div style={{ color: C.gray, fontSize: 13, marginTop: 12 }}>We hold this room for {prop.hold_minutes} minutes while you pay. {prop.policy}</div>
          <div style={{ marginTop: 14, display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button type="submit" disabled={busy} style={btn(busy)}>{busy ? 'One moment…' : `Pay ${money(due)} on Paystack`}</button>
            <button type="button" style={ghost} onClick={() => setPick(null)}>Back</button>
          </div>
        </form>
      )}

      {found && waitFor && (
        <form onSubmit={wait} style={{ ...card, position: 'relative' }}>
          {hidden}
          {waitDone ? (
            <div><div style={{ fontWeight: 800, fontSize: 17 }}>You are on the list.</div>
              <div style={{ marginTop: 6 }}>If a {waitFor.name} room opens up for these dates, we will tell you straight away.</div>
              <div style={{ marginTop: 12 }}><button type="button" style={ghost} onClick={() => { setWaitFor(null); setWaitDone(false) }}>Back to rooms</button></div></div>
          ) : (
            <div style={{ display: 'grid', gap: 12 }}>
              <div style={{ fontWeight: 800, fontSize: 17 }}>Tell me if a {waitFor.name} room opens up</div>
              <div><label style={lab} htmlFor="wn">Your name</label><input id="wn" value={f.name} onChange={set('name')} maxLength={120} style={inp} /></div>
              <div><label style={lab} htmlFor="wp">Phone number</label><input id="wp" type="tel" value={f.phone} onChange={set('phone')} maxLength={40} style={inp} /></div>
              <div><label style={lab} htmlFor="we">Email</label><input id="we" type="email" value={f.email} onChange={set('email')} maxLength={200} style={inp} /></div>
              <div style={{ display: 'flex', gap: 10 }}><button type="submit" disabled={busy} style={btn(busy)}>{busy ? 'One moment…' : 'Add me to the list'}</button><button type="button" style={ghost} onClick={() => setWaitFor(null)}>Back</button></div>
            </div>
          )}
        </form>
      )}

      {prop.phone && <div style={{ color: C.gray, fontSize: 13, margin: '10px 2px 30px' }}>Questions? Call {prop.phone}.</div>}
    </Shell>
  )
}

// ───────────────────────────── the guest's own booking ─────────────────────────────
function Manage({ token }) {
  const [b, setB] = useState(null)
  const [fatal, setFatal] = useState(null)
  const [err, setErr] = useState(null)
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [result, setResult] = useState(null)
  const [now, setNow] = useState(Date.now())

  useEffect(() => { document.title = 'Your booking' }, [])
  useEffect(() => { getStayBooking(token).then(setB).catch((e) => setFatal(stayError(e, 'We could not find this booking.'))) }, [token])
  // while the payment is pending: tick the countdown and re-check every 10 seconds (the first load already verified with Paystack)
  const pending = b?.payment?.status === 'pending'
  useEffect(() => {
    if (!pending) return undefined
    const t1 = setInterval(() => setNow(Date.now()), 1000)
    const t2 = setInterval(() => { getStayBooking(token).then(setB).catch(() => {}) }, 10000)
    return () => { clearInterval(t1); clearInterval(t2) }
  }, [pending, token])

  const cancel = async () => {
    setBusy(true); setErr(null)
    try { setResult(await cancelStayBooking(token)); setB(await getStayBooking(token)); setConfirm(false) } catch (x) { setErr(stayError(x)) } finally { setBusy(false) }
  }

  if (fatal) return <Shell title="Your booking"><div style={card}>{fatal}</div></Shell>
  if (!b) return <Shell title="Your booking"><div style={{ color: C.gray }}>One moment…</div></Shell>

  const left = pending && b.payment.hold_expires_at ? Math.max(0, Math.floor((new Date(b.payment.hold_expires_at).getTime() - now) / 1000)) : null
  const mm = left != null ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : null
  const headline = { confirmed: 'Your booking is confirmed', held: pending ? 'Waiting for your payment' : 'Your booking is being confirmed', cancelled: 'This booking is cancelled', checked_in: 'You are checked in', checked_out: 'Thank you for staying with us', no_show: 'This booking was not used' }[b.status] || 'Your booking'

  return (
    <Shell title={b.property.name} sub={[b.property.address].filter(Boolean).join(', ')}>
      {err && <div role="alert" style={note('err')}>{err}</div>}
      {result && <div style={note('ok')}>{result.refund === 'refunded' ? `Your booking is cancelled. ${money(result.refund_kobo)} is on its way back to you.` : result.refund === 'refund_due' ? `Your booking is cancelled. The property will refund ${money(result.refund_kobo)} to you shortly.` : 'Your booking is cancelled.'}</div>}
      <div style={card}>
        <div style={{ fontWeight: 800, fontSize: 18 }}>{headline}</div>
        {pending && left != null && left > 0 && <div style={{ ...note('ok'), marginTop: 10 }}>Your room is held for {mm}. Finish paying to keep it.</div>}
        {pending && left === 0 && <div style={{ ...note('err'), marginTop: 10 }}>The hold has run out. Please book again.</div>}
        <div style={{ marginTop: 12, display: 'grid', gap: 6, fontSize: 15 }}>
          <div><b>Guest:</b> {b.guest_name}</div>
          <div><b>Room:</b> {b.room_type}</div>
          <div><b>Check-in:</b> {nice(b.check_in)} from {b.check_in_time}</div>
          <div><b>Check-out:</b> {nice(b.check_out)} by {b.check_out_time}</div>
          <div><b>Guests:</b> {b.adults} adult{b.adults === 1 ? '' : 's'}{b.children ? `, ${b.children} child${b.children === 1 ? '' : 'ren'}` : ''}</div>
          <div><b>Total:</b> {money(b.total_kobo)} · <b>Paid:</b> {money(b.paid_kobo)} · <b>To pay at the hotel:</b> {money(b.balance_kobo)}</div>
          <div style={{ color: C.gray, fontSize: 13 }}>Booking reference {b.reference}</div>
        </div>
        {pending && b.payment.pay_url && left !== 0 && <div style={{ marginTop: 14 }}><a href={b.payment.pay_url} style={{ ...btn(false), display: 'inline-flex', alignItems: 'center', textDecoration: 'none' }}>Pay {money(b.payment.amount_kobo)} now</a></div>}
      </div>
      {b.can_cancel && !result && (
        <div style={card}>
          <div style={{ color: C.gray, fontSize: 14 }}>{b.policy} {b.will_refund ? 'If you cancel now, you will be refunded under this rule.' : 'Cancelling now is after the free-cancellation time.'}</div>
          {!confirm ? <div style={{ marginTop: 10 }}><button type="button" style={ghost} onClick={() => setConfirm(true)}>Cancel this booking</button></div>
            : <div style={{ marginTop: 10, display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                <span style={{ fontWeight: 700 }}>Cancel this booking?</span>
                <button type="button" disabled={busy} style={{ ...btn(busy), background: busy ? C.off : C.red }} onClick={cancel}>{busy ? 'One moment…' : 'Yes, cancel it'}</button>
                <button type="button" style={ghost} onClick={() => setConfirm(false)}>Keep it</button></div>}
        </div>
      )}
      {b.property.phone && <div style={{ color: C.gray, fontSize: 13, margin: '10px 2px 30px' }}>Need to change something? Call {b.property.phone}.</div>}
    </Shell>
  )
}

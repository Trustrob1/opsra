/**
 * frontend/src/pages/StayGroup.jsx
 * ONLINE-GROUP-1 - several rooms in one online booking.
 *   RoomStepper  the "- 1 +" control on a room type when the guest is booking several rooms
 *   GroupPanel   names, who pays, how to pay, then "Hold my rooms" (replaces the one-room form on the booking page)
 *   GroupManage  the booker's own page at /stay/group/:token (pay once, or send each guest their link; remove a room; cancel)
 * Nothing here shows a room number. Money is kobo.
 */
import { useEffect, useMemo, useState } from 'react'
import { ds } from '../utils/ds'
import { holdStayGroup, getStayGroup, claimStayGroupPaid, cancelStayGroup, removeStayGroupRoom, stayError } from '../services/stay.service'
import { roomsFrom, canAddMore, dueFor, totalFor, buildHold, roomState } from './stayGroupLogic'

const C = { dark: ds.dark, teal: ds.teal, tealDark: ds.tealDark, mint: ds.mint, border: ds.border, gray: ds.gray, red: '#B42318', redBg: '#FFF5F5', amber: '#8A5A00', amberBg: '#FFF6E0', green: '#0B6B3A', greenBg: '#E7F6EC', navy: '#0F1B2D', off: '#9AA3B2' }
const font = ds.fontDm
const money = (kobo) => `₦${(Number(kobo || 0) / 100).toLocaleString('en-NG', { maximumFractionDigits: 2 })}`
const nice = (s) => new Date(`${String(s).slice(0, 10)}T00:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
const when = (s) => new Date(s).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
const smallCap = { fontSize: 12, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: C.gray }
const card = { background: '#fff', border: `1px solid ${C.border}`, borderRadius: ds.radius.xl, padding: 18, marginBottom: 14, boxShadow: ds.cardShadow }
const fieldBox = { height: 48, border: `1.5px solid ${C.border}`, borderRadius: ds.radius.md, padding: '0 12px', fontSize: 16, fontFamily: font, color: C.dark, background: '#fff', width: '100%', boxSizing: 'border-box' }
const cap = { display: 'block', ...smallCap, marginBottom: 6 }
const ghost = { minHeight: 44, padding: '0 16px', borderRadius: ds.radius.md, border: `1.5px solid ${C.border}`, background: '#fff', color: C.tealDark, fontWeight: 600, fontSize: 14, cursor: 'pointer', fontFamily: font }
const solid = (off, accent = C.teal, ink = '#fff') => ({ minHeight: 46, padding: '0 20px', borderRadius: ds.radius.md, border: 'none', background: off ? C.off : accent, color: off ? '#fff' : ink, fontWeight: 700, fontSize: 15, cursor: off ? 'not-allowed' : 'pointer', fontFamily: font })
const note = (kind) => ({ borderRadius: 10, padding: '10px 14px', marginBottom: 12, fontSize: 14, background: kind === 'err' ? C.redBg : kind === 'ok' ? C.greenBg : C.amberBg, color: kind === 'err' ? C.red : kind === 'ok' ? C.green : C.amber, border: `1px solid ${kind === 'err' ? '#F3C6C2' : kind === 'ok' ? '#BFE3CC' : '#F1DDA6'}` })
const pill = (tone) => ({ display: 'inline-block', borderRadius: 999, padding: '3px 10px', fontSize: 12, fontWeight: 700, background: tone === 'green' ? C.greenBg : tone === 'amber' ? C.amberBg : '#EEF0F4', color: tone === 'green' ? C.green : tone === 'amber' ? C.amber : C.gray })

const methodsOf = (p) => (p?.methods?.length ? p.methods : ['paystack'])
const effMethod = (p, m) => (methodsOf(p).includes(m) ? m : methodsOf(p)[0])
const effPay = (p, m, pay) => (effMethod(p, m) === 'bank_transfer' && p?.bank_pay_options && p.bank_pay_options !== 'both' ? p.bank_pay_options : pay)
const holdText = (mins) => (mins >= 120 && mins % 60 === 0 ? `${mins / 60} hours` : mins >= 60 && mins % 60 === 0 ? '1 hour' : `${mins} minutes`)

// ───────────────────────────── choosing rooms ─────────────────────────────
export function RoomStepper({ t, qty, setQty, types, maxRooms, accent }) {
  const n = Number(qty[t.id]) || 0
  const add = canAddMore(types, qty, t, maxRooms)
  const step = { width: 44, height: 44, borderRadius: 22, border: `1.5px solid ${C.border}`, background: '#fff', fontSize: 22, fontWeight: 700, cursor: 'pointer', fontFamily: font, color: C.dark }
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
      <button type="button" aria-label={`One less ${t.name}`} disabled={n === 0} onClick={() => setQty((q) => ({ ...q, [t.id]: Math.max(0, (Number(q[t.id]) || 0) - 1) }))} style={{ ...step, opacity: n === 0 ? 0.4 : 1 }}>−</button>
      <span aria-live="polite" style={{ minWidth: 22, textAlign: 'center', fontSize: 20, fontWeight: 800, color: n ? accent : C.dark }}>{n}</span>
      <button type="button" aria-label={`One more ${t.name}`} disabled={!add} onClick={() => setQty((q) => ({ ...q, [t.id]: (Number(q[t.id]) || 0) + 1 }))} style={{ ...step, opacity: add ? 1 : 0.4 }}>+</button>
    </div>
  )
}

// ───────────────────────────── details, who pays, pay ─────────────────────────────
export function GroupPanel({ slug, prop, found, qty, adults, children, f, setF, method, setMethod, accent, onAccent, src, hidden, innerRef, narrow }) {
  const rooms = useMemo(() => roomsFrom(found?.types || [], qty), [found, qty])
  const [names, setNames] = useState({})
  const [contacts, setContacts] = useState({})
  const [who, setWho] = useState('booker')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(null)
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }))
  const eachOk = !!prop.group?.each_guest_pays
  const whoNow = eachOk ? who : 'booker'
  const m = effMethod(prop, method)
  const bankMode = m === 'bank_transfer'
  const payNow = effPay(prop, method, f.pay)
  const total = totalFor(rooms)
  const due = dueFor(rooms, payNow)
  const payChoices = [['deposit', 'Pay deposit now', dueFor(rooms, 'deposit')], ['full', 'Pay everything now', total]].filter(([v]) => !bankMode || !prop.bank_pay_options || prop.bank_pay_options === 'both' || prop.bank_pay_options === v)
  const holdLine = whoNow === 'guests' ? `Rooms are held for ${prop.group?.hold_hours ? holdText(prop.group.hold_hours * 60) : '48 hours'}. Each guest pays for their own room, and a room that is not paid by then is released on its own.`
    : bankMode ? `All ${rooms.length} rooms are held for ${holdText(prop.bank_hold_minutes || 240)} after you choose transfer. If we do not see your payment by then, the rooms are released.`
      : `Your rooms are held for ${prop.hold_minutes} minutes while you pay.`

  const submit = async (e) => {
    e.preventDefault(); setErr(null)
    if (rooms.length < 2) { setErr('Choose at least two rooms, or switch to one room.'); return }
    if (!f.name.trim() || !f.phone.trim() || !f.email.trim()) { setErr('Please fill in your name, phone number and email.'); return }
    setBusy(true)
    try {
      const body = buildHold({ rooms, names, contacts, adults, children, check_in: found.check_in, check_out: found.check_out, who_pays: whoNow, name: f.name, phone: f.phone, email: f.email, note: f.note, pay: effPay(prop, method, f.pay), method: m, src })
      const h = await holdStayGroup(slug, { ...body, website: f.website || undefined })
      window.location.assign(h.pay_url || `/stay/group/${h.token}`)
    } catch (x) { setErr(stayError(x)) } finally { setBusy(false) }
  }

  const radio = (on) => ({ border: `${on ? 2 : 1.5}px solid ${on ? accent : C.border}`, background: on ? '#F4F8FF' : '#fff', borderRadius: 10, padding: '12px 14px', display: 'flex', gap: 10, alignItems: 'flex-start', cursor: 'pointer', fontSize: 15 })
  return (
    <aside ref={innerRef} aria-label="Your rooms" style={{ position: narrow ? 'relative' : 'sticky', top: narrow ? undefined : 16, background: '#fff', border: `1px solid ${C.border}`, borderRadius: 18, boxShadow: '0 12px 36px rgba(15,27,45,0.10)', padding: 20, flex: '1 1 340px', minWidth: 300, maxWidth: narrow ? '100%' : 420 }}>
      {hidden}
      {rooms.length === 0 ? <div style={{ color: C.gray, fontSize: 15 }}>Choose how many of each room you want. You can book up to {prop.group?.max_rooms || 5} rooms at once.{prop.phone ? ` For more rooms, call ${prop.phone}.` : ''}</div> : (
        <form onSubmit={submit}>
          <div style={smallCap}>Your rooms</div>
          <div style={{ marginTop: 8, display: 'grid', gap: 4, fontSize: 15 }}>
            {(found.types || []).filter((t) => qty[t.id]).map((t) => <div key={t.id} style={{ display: 'flex', justifyContent: 'space-between' }}><span>{qty[t.id]} × {t.name}</span><span>{money(t.total_kobo * qty[t.id])}</span></div>)}
            <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 800, fontSize: 16, paddingTop: 6, borderTop: `1px solid ${C.border}` }}><span>Total, {found.nights} night{found.nights === 1 ? '' : 's'}</span><span>{money(total)}</span></div>
          </div>

          <div style={{ display: 'grid', gap: 10, marginTop: 16 }}>
            <div><label style={cap} htmlFor="gn">Your full name</label><input id="gn" value={f.name} onChange={set('name')} autoComplete="name" maxLength={120} style={fieldBox} /></div>
            <div><label style={cap} htmlFor="gp">Phone number</label><input id="gp" type="tel" value={f.phone} onChange={set('phone')} autoComplete="tel" maxLength={40} style={fieldBox} /></div>
            <div><label style={cap} htmlFor="ge">Email (your confirmation goes here)</label><input id="ge" type="email" value={f.email} onChange={set('email')} autoComplete="email" maxLength={200} style={fieldBox} /></div>
          </div>

          {eachOk && (
            <fieldset style={{ border: 0, padding: 0, margin: '16px 0 0', display: 'grid', gap: 8 }}>
              <legend style={{ ...smallCap, padding: 0, marginBottom: 8 }}>Who pays?</legend>
              {[['booker', 'I will pay for all rooms', 'One payment for the whole booking.'], ['guests', 'Each guest pays for their own room', 'You get a payment link for each room to share. A room is held until its guest pays or the time runs out.']].map(([v, l, s]) => (
                <label key={v} style={radio(whoNow === v)}><input type="radio" name="gwho" checked={whoNow === v} onChange={() => setWho(v)} /><span><span style={{ display: 'block', fontWeight: 700 }}>{l}</span><span style={{ display: 'block', fontSize: 13, color: C.gray }}>{s}</span></span></label>))}
            </fieldset>)}

          <div style={{ marginTop: 16 }}>
            <div style={{ ...smallCap, marginBottom: 8 }}>Who is staying (optional)</div>
            <div style={{ display: 'grid', gap: 10 }}>
              {rooms.map((r, i) => (
                <div key={i} style={{ border: `1px solid ${C.border}`, borderRadius: 12, padding: 12, display: 'grid', gap: 8 }}>
                  <div style={{ fontWeight: 700, fontSize: 14 }}>Room {i + 1} · {r.type.name}</div>
                  <input aria-label={`Who is staying in room ${i + 1}`} placeholder="Leave blank if it is you" value={names[i] || ''} onChange={(e) => setNames((x) => ({ ...x, [i]: e.target.value }))} maxLength={120} style={{ ...fieldBox, height: 44 }} />
                  {whoNow === 'guests' && <input aria-label={`Phone or email for room ${i + 1}`} placeholder="Phone or email for their payment link (optional)" value={contacts[i] || ''} onChange={(e) => setContacts((x) => ({ ...x, [i]: e.target.value }))} maxLength={200} style={{ ...fieldBox, height: 44 }} />}
                </div>))}
            </div>
          </div>

          {methodsOf(prop).length > 1 && (
            <fieldset style={{ border: 0, padding: 0, margin: '16px 0 0', display: 'grid', gap: 8 }}>
              <legend style={{ ...smallCap, padding: 0, marginBottom: 8 }}>How do you want to pay?</legend>
              {[['paystack', 'Pay now with card', 'Instant confirmation'], ['bank_transfer', 'Bank transfer', `We hold your rooms for ${holdText(prop.bank_hold_minutes || 240)}`]].filter(([v]) => methodsOf(prop).includes(v)).map(([v, l, s]) => (
                <label key={v} style={radio(m === v)}><input type="radio" name="gmethod" checked={m === v} onChange={() => setMethod(v)} /><span><span style={{ display: 'block', fontWeight: 700 }}>{l}</span><span style={{ display: 'block', fontSize: 13, color: C.gray }}>{s}</span></span></label>))}
            </fieldset>)}
          <fieldset style={{ border: 0, padding: 0, margin: '16px 0 0', display: 'grid', gap: 8 }}>
            <legend style={{ ...smallCap, padding: 0, marginBottom: 8 }}>{whoNow === 'guests' ? 'What each guest pays now' : 'What to pay now'}</legend>
            {payChoices.map(([v, l, amt]) => (
              <label key={v} style={{ ...radio(payNow === v), justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ display: 'flex', gap: 10, alignItems: 'center' }}><input type="radio" name="gpay" checked={payNow === v} onChange={() => setF((x) => ({ ...x, pay: v }))} />{l}</span><span style={{ fontWeight: 700 }}>{money(amt)}</span>
              </label>))}
          </fieldset>

          {err && <div role="alert" style={{ ...note('err'), marginTop: 14, marginBottom: 0 }}>{err}</div>}
          <button type="submit" disabled={busy} style={{ ...solid(busy, accent, onAccent), width: '100%', minHeight: 52, marginTop: 16, borderRadius: ds.radius.lg, fontSize: 16 }}>
            {busy ? 'One moment…' : whoNow === 'guests' ? `Hold my ${rooms.length} rooms` : bankMode ? `Hold my ${rooms.length} rooms · ${money(due)} by transfer` : `Pay ${money(due)} for ${rooms.length} rooms`}
          </button>
          <div style={{ marginTop: 10, textAlign: 'center', fontSize: 13, color: C.gray }}>{holdLine}</div>
        </form>)}
    </aside>
  )
}

// ───────────────────────────── the booker's page ─────────────────────────────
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

export function GroupManage({ token }) {
  const [b, setB] = useState(null)
  const [fatal, setFatal] = useState(null)
  const [err, setErr] = useState(null)
  const [busy, setBusy] = useState(false)
  const [drop, setDrop] = useState(null)
  const [confirmAll, setConfirmAll] = useState(false)
  const [result, setResult] = useState(null)
  const [now, setNow] = useState(Date.now())
  const [shot, setShot] = useState(null)
  const [copied, setCopied] = useState('')

  useEffect(() => { document.title = 'Your group booking' }, [])
  const reload = () => getStayGroup(token).then(setB)
  useEffect(() => { reload().catch((e) => setFatal(stayError(e, 'We could not find this booking.'))) }, [token])  // eslint-disable-line react-hooks/exhaustive-deps
  const pending = !!b && (b.payment?.status === 'pending' || (b.rooms || []).some((r) => r.payment?.status === 'pending'))
  useEffect(() => {
    if (!pending) return undefined
    const t1 = setInterval(() => setNow(Date.now()), 1000)
    const t2 = setInterval(() => { reload().catch(() => {}) }, 10000)
    return () => { clearInterval(t1); clearInterval(t2) }
  }, [pending, token])  // eslint-disable-line react-hooks/exhaustive-deps

  const copy = (key, text) => { try { navigator.clipboard.writeText(String(text)); setCopied(key); setTimeout(() => setCopied(''), 1500) } catch { /* the text is on screen to copy by hand */ } }
  const share = async (r) => {
    const text = `Your room at ${b.property.name}, ${nice(b.check_in)} to ${nice(b.check_out)}. Pay and manage it here:`
    if (navigator.share) { try { await navigator.share({ title: b.property.name, text, url: r.link }); return } catch { /* cancelled */ } }
    copy(`s${r.n}`, r.link)
  }
  const run = async (fn) => { setBusy(true); setErr(null); try { await fn() } catch (x) { setErr(stayError(x)) } finally { setBusy(false) } }
  const iPaid = () => run(async () => { setB(await claimStayGroupPaid(token, shot)); setShot(null) })
  const removeRoom = () => run(async () => { setResult(await removeStayGroupRoom(token, drop.n)); setDrop(null); await reload() })
  const cancelAll = () => run(async () => { setResult(await cancelStayGroup(token)); setConfirmAll(false); await reload() })

  if (fatal) return <Shell title="Your group booking"><div style={card}>{fatal}</div></Shell>
  if (!b) return <Shell title="Your group booking"><div style={{ color: C.gray }}>One moment…</div></Shell>

  const guestsPay = b.who_pays === 'guests'
  const live = b.rooms.filter((r) => r.status !== 'cancelled')
  const paidRooms = live.filter((r) => r.status === 'confirmed').length
  const gp = b.payment
  const bankPay = gp?.method === 'bank_transfer' ? gp : null
  const left = b.hold_expires_at && pending ? Math.max(0, Math.floor((new Date(b.hold_expires_at).getTime() - now) / 1000)) : null
  const mm = left != null ? `${Math.floor(left / 3600) ? `${Math.floor(left / 3600)}:` : ''}${String(Math.floor((left % 3600) / 60)).padStart(2, '0')}:${String(left % 60).padStart(2, '0')}` : null
  const headline = live.length === 0 ? 'This booking was cancelled'
    : guestsPay ? (paidRooms === live.length ? 'Your booking is confirmed' : `${paidRooms} of ${live.length} rooms paid`)
      : gp?.status === 'paid' || paidRooms === live.length ? 'Your booking is confirmed'
        : bankPay?.claimed ? 'We are checking your payment' : bankPay ? 'Send one transfer to confirm all rooms' : 'Waiting for your payment'
  const removeBusy = drop && busy

  return (
    <Shell title={b.property.name} sub={[b.property.address].filter(Boolean).join(', ')}>
      {err && <div role="alert" style={note('err')}>{err}</div>}
      {result && <div style={note('ok')}>{result.rooms ? `Your booking is cancelled.` : 'That room was removed.'} {result.refund === 'refunded' ? `${money(result.refund_kobo)} is on its way back to you.` : result.refund === 'refund_due' ? `The property will refund ${money(result.refund_kobo)} to you.` : result.refund === 'none' && 'No refund is due under the cancellation policy.'}</div>}

      <div style={card}>
        <div style={{ fontWeight: 800, fontSize: 18 }}>{headline}</div>
        <div style={{ color: C.gray, fontSize: 14, marginTop: 4 }}>Your group booking · {nice(b.check_in)} to {nice(b.check_out)} · {b.nights} night{b.nights === 1 ? '' : 's'}</div>
        {pending && b.hold_expires_at && left !== 0 && !bankPay?.claimed && (
          <div style={{ ...note('warn'), marginTop: 12, marginBottom: 0 }}>{guestsPay ? `Rooms are held until ${when(b.hold_expires_at)}. A room that is not paid by then is released on its own.` : `Your rooms are held until ${when(b.hold_expires_at)}. Finish paying to keep them. (${mm} left)`}</div>)}
        {bankPay?.claimed && pending && <div style={{ ...note('ok'), marginTop: 12, marginBottom: 0 }}>Thank you. {b.property.name} is checking your transfer. Your rooms stay held and we will email you once it is confirmed.</div>}
        {pending && left === 0 && <div style={{ ...note('err'), marginTop: 12, marginBottom: 0 }}>The hold has run out. Please book again.</div>}

        {!guestsPay && pending && bankPay?.bank && left !== 0 && (
          <div style={{ marginTop: 14, borderTop: `1px solid ${C.border}`, paddingTop: 14 }}>
            <div style={smallCap}>Transfer {money(bankPay.amount_kobo)} for all {live.length} rooms to</div>
            <div style={{ marginTop: 8, display: 'grid', gap: 8 }}>
              {[['Bank', bankPay.bank.bank_name, null], ['Account name', bankPay.bank.account_name, null], ['Account number', bankPay.bank.account_number, 'num'], ['Amount', money(bankPay.amount_kobo), null], ['Put this in the description', bankPay.bank.reference, 'ref']].map(([k, v, c]) => (
                <div key={k} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, fontSize: 15 }}>
                  <span style={{ color: C.gray }}>{k}</span>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700 }}>{v}{c && <button type="button" style={{ ...ghost, minHeight: 32, padding: '0 10px', fontSize: 12 }} onClick={() => copy(c, v)}>{copied === c ? 'Copied' : 'Copy'}</button>}</span>
                </div>))}
            </div>
            {!bankPay.claimed && (
              <div style={{ marginTop: 14 }}>
                <label style={{ ...smallCap, display: 'block', marginBottom: 6 }} htmlFor="gshot">Photo of your receipt (optional)</label>
                <input id="gshot" type="file" accept="image/*" onChange={(e) => setShot(e.target.files?.[0] || null)} style={{ fontSize: 14 }} />
                <div style={{ marginTop: 12 }}><button type="button" disabled={busy} style={solid(busy)} onClick={iPaid}>{busy ? 'One moment…' : 'I have paid'}</button></div>
                <div style={{ marginTop: 8, fontSize: 13, color: C.gray }}>Tap this after you have sent the money, so the hotel knows to check.</div>
              </div>)}
          </div>)}
        {!guestsPay && pending && gp?.pay_url && left !== 0 && <div style={{ marginTop: 14 }}><a href={gp.pay_url} style={{ ...solid(false), display: 'inline-flex', alignItems: 'center', textDecoration: 'none' }}>Pay {money(gp.amount_kobo)} now</a></div>}
      </div>

      {guestsPay && live.length > 0 && <div style={{ ...note('warn'), marginBottom: 12 }}>Send each guest their link. They can open it on any phone, no account needed.</div>}
      {b.rooms.map((r) => {
        const st = roomState(r)
        const out = r.status === 'cancelled'
        return (
          <div key={r.n} style={{ ...card, opacity: out ? 0.6 : 1 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'flex-start' }}>
              <div><div style={{ ...smallCap }}>Room {r.n} · {r.room_type}{r.room_number ? ` · No. ${r.room_number}` : ''}</div><div style={{ fontWeight: 800, fontSize: 17, marginTop: 2 }}>{r.guest_name}</div></div>
              <div style={{ textAlign: 'right' }}><div style={{ fontWeight: 800 }}>{money(r.total_kobo)}</div><span style={pill(st.tone)}>{st.text}</span></div>
            </div>
            {r.payment?.claimed && r.status === 'held' && <div style={{ marginTop: 8, fontSize: 13, color: C.gray }}>The hotel is checking this payment. You will get a message when the room is confirmed.</div>}
            {guestsPay && !out && r.status === 'held' && (
              <div style={{ marginTop: 10, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <span style={{ flex: '1 1 200px', minWidth: 0, fontSize: 13, color: C.gray, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.link.replace(/^https?:\/\//, '')}</span>
                <button type="button" style={{ ...ghost, minHeight: 38 }} onClick={() => copy(`c${r.n}`, r.link)}>{copied === `c${r.n}` ? 'Copied' : 'Copy link'}</button>
                <button type="button" style={{ ...ghost, minHeight: 38 }} onClick={() => share(r)}>Share</button>
              </div>)}
            {guestsPay && r.status === 'confirmed' && <div style={{ marginTop: 8, fontSize: 13, color: C.green, fontWeight: 600 }}>Room confirmed</div>}
            {r.can_remove && <div style={{ marginTop: 10 }}><button type="button" style={{ ...ghost, minHeight: 38, color: C.red }} onClick={() => { setDrop(r); setResult(null) }}>Remove room</button></div>}
          </div>)
      })}
      {guestsPay && live.some((r) => r.has_own_email) && <div style={{ fontSize: 13, color: C.gray, margin: '0 2px 14px' }}>We also emailed these links to the guests who have an email address.</div>}

      {drop && (
        <div role="dialog" aria-label={`Remove room ${drop.n}`} style={{ ...card, border: `2px solid ${C.red}` }}>
          <div style={{ fontWeight: 800, fontSize: 17 }}>Remove Room {drop.n}?</div>
          <div style={{ fontSize: 14, marginTop: 6 }}>{drop.room_type} for {drop.guest_name}, {nice(b.check_in)} to {nice(b.check_out)}. The room goes back on sale.</div>
          <div style={{ display: 'grid', gap: 4, marginTop: 10, fontSize: 15 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}><span style={{ color: C.gray }}>Room {drop.n} total</span><span>{money(drop.total_kobo)}</span></div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}><span style={{ color: C.gray }}>Paid towards it</span><span>{money(drop.paid_kobo)}</span></div>
          </div>
          {drop.paid_kobo > 0 && <div style={{ fontSize: 13, color: C.gray, marginTop: 8 }}>{b.policy} {b.will_refund ? 'If you remove it now, you will be refunded under this rule.' : 'Removing it now is after the free-cancellation time.'} Card payments go back to your card. For bank transfers the hotel returns the money to you and will contact you.</div>}
          <div style={{ display: 'flex', gap: 10, marginTop: 12, flexWrap: 'wrap' }}>
            <button type="button" disabled={removeBusy} style={{ ...solid(removeBusy, C.red) }} onClick={removeRoom}>{removeBusy ? 'One moment…' : 'Remove this room'}</button>
            <button type="button" style={ghost} onClick={() => setDrop(null)}>Keep it</button>
          </div>
        </div>)}

      <div style={card}>
        <div style={{ display: 'grid', gap: 6, fontSize: 15 }}>
          <div><b>Total:</b> {money(b.total_kobo)} · <b>Paid:</b> {money(b.paid_kobo)} · <b>To pay at the hotel:</b> {money(b.balance_kobo)}</div>
          <div style={{ color: C.gray, fontSize: 13 }}>Booking reference {b.reference}</div>
        </div>
      </div>
      {b.can_cancel && (
        <div style={card}>
          <div style={{ color: C.gray, fontSize: 14 }}>{b.policy} {b.will_refund ? 'If you cancel everything now, you will be refunded under this rule.' : 'Cancelling now is after the free-cancellation time.'}</div>
          {!confirmAll ? <div style={{ marginTop: 10 }}><button type="button" style={ghost} onClick={() => setConfirmAll(true)}>Cancel the whole booking</button></div>
            : <div style={{ marginTop: 10, display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                <span style={{ fontWeight: 700 }}>Cancel all {live.length} rooms?</span>
                <button type="button" disabled={busy} style={solid(busy, C.red)} onClick={cancelAll}>{busy ? 'One moment…' : 'Yes, cancel all'}</button>
                <button type="button" style={ghost} onClick={() => setConfirmAll(false)}>Keep it</button></div>}
        </div>)}
      {b.property.phone && <div style={{ color: C.gray, fontSize: 13, margin: '10px 2px 30px' }}>Need to change something? Call {b.property.phone}.</div>}
    </Shell>
  )
}

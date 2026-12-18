/**
 * frontend/src/pages/GuestServices.jsx
 * HOSP-9b / GUEST-UI-1 - what a guest can ask for from the QR code in their room besides food: the hotel's own services (laundry, car wash, ...),
 * housekeeping (towels, a clean room) and problem reports. Services and housekeeping requests wait for staff and can be followed on
 * /room/request/:token; a problem report goes straight to the housekeeping problems list. Money travels as kobo.
 */
import { useCallback, useEffect, useState } from 'react'
import { placeGuestRequest, getGuestRequest, cancelGuestRequest, callReception, claimRequestPaid, stayError } from '../services/stay.service'
import { payChoices, firstChoice, payNote, depositProblem, depositLeast, HOW, WHEN } from '../modules/hospitality/requestsLogic'   // ROOM-REQ-1
import { T, sh, Icon, Tile, KIND, Screen, TopBar, BottomBar, Chip, Stepper, Choice, Field, Notice, Label, Foot } from './guestKit'

const { INK, MUTE, LINE, ACC, GOOD, BAD } = T
const naira = (k) => `₦${(Number(k || 0) / 100).toLocaleString('en-NG', { maximumFractionDigits: 2 })}`
const PICKUPS = [['now', 'As soon as possible'], ['this_evening', 'This evening'], ['tomorrow', 'Tomorrow']]
const HOW_ICON = { room_bill: 'bill', cash: 'cash', card: 'card', bank_transfer: 'bank', pos: 'card' }
const WHEN_ICON = { before: 'clock', after: 'check', deposit: 'wallet' }

const getSurname = () => { try { return sessionStorage.getItem('rs_surname') || '' } catch { return '' } }
const keepSurname = (v) => { try { sessionStorage.setItem('rs_surname', v) } catch { /* private mode */ } }
const getSession = () => { try { return sessionStorage.getItem('rs_session') || '' } catch { return '' } }      // ROOM-GATE-1: set by the room page once the guest has entered

/** The part every form shares: surname (only if not already verified), honeypot, error. */
function Who({ surname, setSurname, website, setWebsite, err }) {
  const entered = !!getSession()
  return (
    <div>
      {!entered && <Field id="gs-sur" label="Your surname (as on your booking)"><input id="gs-sur" style={sh.input} autoComplete="family-name" value={surname} onChange={(e) => { setSurname(e.target.value); keepSurname(e.target.value) }} /></Field>}
      <input tabIndex={-1} autoComplete="off" aria-hidden="true" style={{ position: 'absolute', left: '-9999px', height: 0, width: 0, opacity: 0 }} value={website} onChange={(e) => setWebsite(e.target.value)} name="website" />
      {err && <Notice kind="err">{err}</Notice>}
    </div>
  )
}

function useForm(code, onSent) {
  const [surname, setSurname] = useState(getSurname)
  const [website, setWebsite] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const send = async (body) => {
    setBusy(true); setErr('')
    try {
      const r = await placeGuestRequest(code, { surname: surname.trim(), session: getSession() || undefined, website, ...body })
      if (r.payment?.pay_url) { window.location.assign(r.payment.pay_url); return }      // ROOM-REQ-1: a card paid up front goes to the card page first
      if (r.token) { window.location.assign(`/room/request/${r.token}`); return }
      onSent(r)
    } catch (e) { setErr(stayError(e)) } finally { setBusy(false) }
  }
  return { surname, setSurname, website, setWebsite, err, busy, send }
}

/** Laundry, car wash or any other service the hotel has switched on. */
export function ServiceForm({ code, service, onBack, ways = {} }) {
  const f = useForm(code, () => {})
  const [qty, setQty] = useState({})
  const [option, setOption] = useState(service.options?.[0] || '')
  const [pickup, setPickup] = useState('now')
  const [plate, setPlate] = useState('')
  const [note, setNote] = useState('')
  const outside = service.provider === 'outside' || service.pay_to === 'provider'
  const [choice, setChoice] = useState(() => firstChoice(service, service.price_mode === 'flat' ? service.flat_price_kobo : 1, ways))
  const [depText, setDepText] = useState('')
  const picked = (service.items || []).filter((i) => qty[i.name] > 0)
  const count = picked.reduce((s, i) => s + qty[i.name], 0)
  const total = service.price_mode === 'per_item' ? picked.reduce((s, i) => s + i.price_kobo * qty[i.name], 0) : service.price_mode === 'flat' ? service.flat_price_kobo : 0
  const choices = payChoices(service, total, ways)
  const when = choices.whens.includes(choice.when) ? choice.when : choices.whens[0] || 'after'
  const hows = choices.howFor(when)
  const how = hows.includes(choice.how) ? choice.how : hows[0] || 'room_bill'
  const depKobo = Math.round(Number(depText || 0) * 100)
  const depBad = !outside && when === 'deposit' ? depositProblem(depKobo, total, service.deposit_min_pct) : ''
  const ready = !f.busy && f.surname.trim().length >= 2 && (service.price_mode !== 'per_item' || count > 0 || outside) && (!service.asks_plate || plate.trim().length >= 2) && !depBad
  const bump = (n, d) => setQty((q) => ({ ...q, [n]: Math.max(0, Math.min(30, (q[n] || 0) + d)) }))
  const [icon, bg, fg] = KIND[service.kind] || KIND.other
  const priceless = outside || service.price_mode === 'on_request'
  return (
    <Screen bar={<BottomBar label={f.busy ? 'Sending…' : priceless ? 'Send request' : (when !== 'after' && (how === 'card' || how === 'bank_transfer')) ? `Send and pay ${naira(when === 'deposit' ? depKobo : total)}` : 'Send request'} right={priceless ? '' : naira(total)} enabled={ready}
      note={outside ? 'The front desk passes your request to the driver and tells you when it is accepted.' : `The front desk confirms it. ${payNote({ when, how }, total, depKobo)}`}
      onClick={() => f.send({ kind: 'service', service_id: service.id, option: option || null, pickup, plate: service.asks_plate ? plate : null, note: note.trim() || null, lines: service.price_mode === 'per_item' ? picked.map((i) => ({ name: i.name, quantity: qty[i.name] })) : null,
        ...(outside ? {} : { pay_when: when, pay_method: how, deposit_kobo: when === 'deposit' ? depKobo : undefined }) })} />}>
      <TopBar title={service.name} sub={service.price_mode === 'flat' ? naira(service.flat_price_kobo) : service.price_mode === 'per_item' ? 'Choose what you need' : outside ? 'Price agreed with the driver' : 'The team will tell you the price'} onBack={onBack} right={<Tile n={icon} bg={bg} color={fg} size={44} />} />
      {service.description && <p style={{ color: MUTE, margin: '0 2px 12px', lineHeight: 1.45 }}>{service.description}</p>}
      {service.options?.length > 0 && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '0 0 12px' }}>{service.options.map((o) => <Chip key={o} on={option === o} onClick={() => setOption(o)}>{o}</Chip>)}</div>}
      {service.price_mode === 'per_item' && (
        <div style={{ ...sh.card, padding: '4px 16px' }}>
          {service.items.map((i, idx) => (
            <div key={i.name} style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 64, borderTop: idx ? `1px solid ${LINE}` : 0 }}>
              <div style={{ flex: 1 }}><div style={{ fontWeight: 800 }}>{i.name}</div><div style={{ fontSize: 13, color: MUTE }}>{naira(i.price_kobo)} each</div></div>
              <Stepper n={qty[i.name] || 0} name={i.name} onMinus={() => bump(i.name, -1)} onPlus={() => bump(i.name, 1)} />
            </div>
          ))}
        </div>
      )}
      {service.price_mode === 'flat' && <div style={{ ...sh.card, display: 'flex', justifyContent: 'space-between', fontWeight: 800, fontSize: 18 }}><span>Price</span><span>{naira(service.flat_price_kobo)}</span></div>}
      {outside && <Notice kind="warn" icon="info">{service.provider_name ? `${service.provider_name} will do this for you. ` : ''}You agree the price and pay the driver directly{service.provider_accepts?.length ? ` (${service.provider_accepts.map((m) => HOW[m].toLowerCase()).join(', ')})` : ''}. The hotel does not set it.</Notice>}
      {!outside && service.price_mode === 'on_request' && <Notice kind="warn" icon="info">The team will tell you the price before it is added to your bill.</Notice>}
      {service.asks_plate && (
        <Field id="gs-plate" label="Car plate number"><input id="gs-plate" style={sh.input} maxLength={14} value={plate} onChange={(e) => setPlate(e.target.value)} placeholder="ABC 123 XY" /></Field>
      )}
      <Label>When should we come?</Label>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>{PICKUPS.map(([v, l]) => <Chip key={v} on={pickup === v} onClick={() => setPickup(v)}>{l}</Chip>)}</div>
      <input aria-label="Note" style={{ ...sh.input, minHeight: 50, fontSize: 15 }} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note, for example: starch the shirts" />
      {!outside && (choices.whens.length > 1 || hows.length > 1) && (
        <>
          {choices.whens.length > 1 && <>
            <Label>When do you want to pay?</Label>
            <div role="radiogroup" aria-label="When do you want to pay?">{choices.whens.map((w) => <Choice key={w} on={when === w} icon={WHEN_ICON[w]} title={WHEN[w]} onClick={() => setChoice({ when: w, how: choices.howFor(w)[0] })} />)}</div></>}
          {when === 'deposit' && <Field id="gs-dep" label={`Deposit now (₦, at least ${(depositLeast(total, service.deposit_min_pct) / 100).toLocaleString('en-NG')})`} error={!!(depText && depBad)} hint={depText && depBad ? depBad : undefined}>
            <input id="gs-dep" inputMode="decimal" style={{ ...sh.input, borderColor: depText && depBad ? BAD : LINE }} value={depText} onChange={(e) => setDepText(e.target.value.replace(/[^\d.]/g, ''))} /></Field>}
          <Label>How do you want to pay?</Label>
          <div role="radiogroup" aria-label="How do you want to pay?">{hows.map((h) => <Choice key={h} on={how === h} icon={HOW_ICON[h]} title={HOW[h]} onClick={() => setChoice({ when, how: h })} />)}</div>
        </>)}
      <div style={{ marginTop: 14 }}><Who {...f} /></div>
    </Screen>
  )
}

/** Towels, pillows, toiletries or a clean room. */
export function HousekeepingForm({ code, menu, onBack }) {
  const f = useForm(code, () => {})
  const [type, setType] = useState(menu.housekeeping?.[0]?.key || '')
  const [quantity, setQuantity] = useState(1)
  const [note, setNote] = useState('')
  const ready = !f.busy && type && f.surname.trim().length >= 2
  const [icon, bg, fg] = KIND.housekeeping
  return (
    <Screen bar={<BottomBar label={f.busy ? 'Sending…' : 'Send request'} enabled={ready} onClick={() => f.send({ kind: 'housekeeping', hk_type: type, quantity: type === 'clean_room' ? null : quantity, note: note.trim() || null })} />}>
      <TopBar title="Housekeeping" sub="What do you need in your room?" onBack={onBack} right={<Tile n={icon} bg={bg} color={fg} size={44} />} />
      <div role="radiogroup" aria-label="What do you need?" style={{ marginTop: 6 }}>
        {(menu.housekeeping || []).map((h) => <Choice key={h.key} on={type === h.key} title={h.label} onClick={() => setType(h.key)} />)}
      </div>
      {type && type !== 'clean_room' && (
        <div style={{ ...sh.card, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <b>How many?</b>
          <Stepper n={quantity} name="item" min={1} onMinus={() => setQuantity((q) => Math.max(1, q - 1))} onPlus={() => setQuantity((q) => Math.min(5, q + 1))} />
        </div>
      )}
      <input aria-label="Note" style={{ ...sh.input, minHeight: 50, fontSize: 15, marginBottom: 12 }} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (optional)" />
      <Who {...f} />
    </Screen>
  )
}

/** Something is wrong in the room. Goes straight onto the housekeeping problems list. */
export function ProblemForm({ code, menu, onBack }) {
  const [sent, setSent] = useState(false)
  const f = useForm(code, () => setSent(true))
  const [cat, setCat] = useState('')
  const [note, setNote] = useState('')
  const ready = !f.busy && cat && f.surname.trim().length >= 2
  const [icon, bg, fg] = KIND.problem
  if (sent) {
    return (
      <Screen>
        <div style={{ padding: '70px 10px 0', textAlign: 'center' }}>
          <span style={{ width: 84, height: 84, borderRadius: '50%', background: T.GOODS, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}><Icon n="check" size={40} color={GOOD} w={2.2} /></span>
          <div style={{ fontSize: 28, fontWeight: 800, letterSpacing: '-.02em', marginTop: 22 }}>Thank you</div>
          <div style={{ fontSize: 15.5, color: MUTE, marginTop: 10, lineHeight: 1.5 }}>We have told the team about the problem in your room. If it is urgent, please also call reception.</div>
        </div>
        <button type="button" style={{ ...sh.ghost, marginTop: 26 }} onClick={onBack}>Back to home</button>
      </Screen>
    )
  }
  return (
    <Screen bar={<BottomBar label={f.busy ? 'Sending…' : 'Report it'} enabled={ready} onClick={() => f.send({ kind: 'problem', category: cat, note: note.trim() || null })} />}>
      <TopBar title="Report a problem" sub="What is wrong?" onBack={onBack} right={<Tile n={icon} bg={bg} color={fg} size={44} />} />
      <div role="radiogroup" aria-label="What is wrong?" style={{ marginTop: 6 }}>
        {(menu.problems || []).map((p) => <Choice key={p.key} on={cat === p.key} title={p.label} onClick={() => setCat(p.key)} />)}
      </div>
      <input aria-label="Details" style={{ ...sh.input, minHeight: 50, fontSize: 15, marginBottom: 12 }} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Tell us more (optional)" />
      <Who {...f} />
    </Screen>
  )
}

const STATUS = {
  waiting: ['Request received', 'The team will pick it up shortly. This page updates by itself.'],
  confirmed: ['On it', 'The team has accepted your request.'],
  done: ['Done', ''],
  declined: ['Sorry, we could not do this', ''],
  cancelled: ['Request cancelled', 'Nothing will be done.'],
}
const ORDER = ['waiting', 'confirmed', 'done']
const TRIP = { sent: 'Sent to the driver', accepted: 'The driver accepted', on_way: 'The driver is on the way', picked_up: 'You are on your trip', done: 'Trip finished', declined: 'The driver cannot do it. The front desk will arrange another.' }
const tel = (p) => `tel:${String(p).replace(/[^\d+]/g, '')}`

/** Follow one request: a step-by-step tracker, the details, and how it is paid. */
export function RequestTrack({ token }) {
  const [r, setR] = useState(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [shot, setShot] = useState(null)
  const load = useCallback(() => { getGuestRequest(token).then(setR).catch((e) => setErr(stayError(e, 'We could not find this request.'))) }, [token])
  useEffect(() => { load(); const t = setInterval(() => { if (document.visibilityState === 'visible') load() }, 6000); return () => clearInterval(t) }, [load])
  const claim = async () => { setBusy(true); setErr(''); try { setR(await claimRequestPaid(token, shot)) } catch (e) { setErr(stayError(e)) } finally { setBusy(false) } }
  const cancel = async () => { setBusy(true); setErr(''); try { await cancelGuestRequest(token); load() } catch (e) { setErr(stayError(e)) } finally { setBusy(false) } }
  if (!r) return <Screen>{err ? <div style={{ ...sh.card, marginTop: 24 }} role="alert">{err}</div> : <div style={{ padding: '60px 6px', color: MUTE }}>Loading…</div>}</Screen>
  const [title, line] = STATUS[r.status] || ['Your request', '']
  const detail = r.status === 'declined' ? r.reason : r.status === 'done' && r.total_kobo > 0 && r.pay_method === 'room_bill' && r.pay_to !== 'provider' ? `${naira(r.total_kobo)} has been added to your room bill.` : line
  const stage = ORDER.indexOf(r.status)
  const steps = stage >= 0 ? [['Received', stage >= 0], ['Accepted by the team', stage >= 1], ['Done', stage >= 2]] : null
  const cur = steps ? steps.findIndex(([, d]) => !d) : -1
  return (
    <Screen>
      <div aria-live="polite">
        <TopBar title={title} sub="Your request" />
        {detail ? <p style={{ color: MUTE, margin: '0 2px 14px', lineHeight: 1.45 }}>{detail}</p> : null}
        {steps && (
          <div style={sh.card}>
            {steps.map(([s, done], i) => (
              <div key={s} style={{ display: 'flex', gap: 14 }}>
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                  <span aria-hidden="true" style={{ width: 24, height: 24, borderRadius: '50%', background: done ? GOOD : i === cur ? ACC : '#fff', border: done ? 0 : `2px solid ${i === cur ? ACC : '#D3D6DC'}`, display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: i === cur ? `0 0 0 5px ${T.ACCS}` : 'none', flex: '0 0 auto' }}>{done && <Icon n="check" size={14} color="#fff" w={3} />}</span>
                  {i < steps.length - 1 && <span style={{ width: 2, flex: 1, minHeight: 20, background: done ? GOOD : LINE }} />}
                </div>
                <div style={{ paddingBottom: i < steps.length - 1 ? 14 : 0, fontWeight: 800, fontSize: 15, color: done || i === cur ? INK : '#9AA0AC', paddingTop: 1 }}>{s}</div>
              </div>
            ))}
          </div>
        )}
        <div style={sh.card}>
          <div style={{ fontWeight: 800, fontSize: 16 }}>{r.title}</div>
          {r.option && <div style={{ color: MUTE, fontSize: 14, marginTop: 2 }}>{r.option}</div>}
          {r.plate && <div style={{ color: MUTE, fontSize: 14 }}>Car: {r.plate}</div>}
          {r.pickup && <div style={{ color: MUTE, fontSize: 14 }}>When: {r.pickup}</div>}
          {r.lines.map((l, i) => <div key={i} style={{ padding: '3px 0', fontWeight: 600 }}>{l.quantity} × {l.name}</div>)}
          {r.total_kobo > 0 && <div style={{ marginTop: 10, paddingTop: 10, borderTop: `1px solid ${LINE}`, fontWeight: 800, display: 'flex', justifyContent: 'space-between' }}><span>{r.pay_method === 'room_bill' || !r.pay_method ? 'Added to your room bill when done' : 'Total'}</span><span>{naira(r.total_kobo)}</span></div>}
        </div>
        {r.pay_to === 'provider' && <Notice kind="warn" icon="info">{r.provider_name ? `${r.provider_name} will do this. ` : ''}You pay the driver directly{r.provider_phone ? <> · <a href={tel(r.provider_phone)} style={{ color: ACC, fontWeight: 800 }}>{r.provider_phone}</a></> : ''}.{r.provider_status && TRIP[r.provider_status] ? <b style={{ display: 'block', marginTop: 4 }}>{TRIP[r.provider_status]}</b> : null}</Notice>}
        {r.payment && r.payment.state === 'waiting' && r.payment.method === 'card' && r.payment.pay_url && <a href={r.payment.pay_url} style={{ ...sh.primary, marginBottom: 12 }}>Pay {naira(r.payment.amount_kobo)} by card</a>}
        {r.payment && r.payment.state === 'waiting' && r.payment.method === 'bank_transfer' && r.payment.bank && (
          <div style={sh.card}>
            <div style={{ fontWeight: 800, marginBottom: 8 }}>Send exactly {naira(r.payment.amount_kobo)}</div>
            {[['Bank', r.payment.bank.bank_name], ['Account name', r.payment.bank.account_name], ['Account number', r.payment.bank.account_number], ['Put this in the description', r.payment.reference]].map(([k, v]) => (
              <div key={k} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: '4px 0' }}><span style={{ color: MUTE }}>{k}</span><b style={{ textAlign: 'right', wordBreak: 'break-word' }}>{v}</b></div>))}
            <label htmlFor="rt-shot" style={{ display: 'block', color: MUTE, fontSize: 13, marginTop: 10 }}>Photo of your receipt (optional)</label>
            <input id="rt-shot" type="file" accept="image/*" onChange={(e) => setShot(e.target.files?.[0] || null)} style={{ fontSize: 14, marginBottom: 12 }} />
            <button type="button" style={{ ...sh.primary, opacity: busy ? 0.6 : 1 }} disabled={busy} onClick={claim}>{busy ? 'One moment…' : 'I have paid'}</button>
          </div>)}
        {r.payment && r.payment.state === 'claimed' && <Notice kind="warn" icon="clock">Thank you. The hotel is checking your transfer of {naira(r.payment.amount_kobo)}.</Notice>}
        {r.payment && r.payment.state === 'paid' && <Notice kind="ok">Your payment of {naira(r.payment.amount_kobo)} has been received.</Notice>}
        {err && <Notice kind="err">{err}</Notice>}
        {r.can_cancel && <button type="button" style={{ ...sh.ghost, color: BAD, opacity: busy ? 0.6 : 1 }} disabled={busy} onClick={cancel}>{busy ? 'Cancelling…' : 'Cancel this request'}</button>}
      </div>
    </Screen>
  )
}

/** Reception: ring them, or leave a short message so they get in touch. */
export function ReceptionView({ code, menu, onBack }) {
  const phone = menu.info?.reception_phone
  const [surname, setSurname] = useState(getSurname)
  const [website, setWebsite] = useState('')
  const [message, setMessage] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)
  const ready = !busy && surname.trim().length >= 2
  const send = async () => {
    setBusy(true); setErr('')
    try { await callReception(code, { surname: surname.trim(), session: getSession() || undefined, message: message.trim() || null, website }); setSent(true) } catch (e) { setErr(stayError(e)) } finally { setBusy(false) }
  }
  const [icon, bg, fg] = KIND.reception
  return (
    <Screen bar={!sent ? <BottomBar label={busy ? 'Sending…' : 'Ask reception to call me'} enabled={ready} onClick={send} /> : null}>
      <TopBar title="Call reception" sub="We are here to help" onBack={onBack} right={<Tile n={icon} bg={bg} color={fg} size={44} />} />
      {phone && <a href={tel(phone)} style={{ ...sh.primary, marginBottom: 12 }}><Icon n="phone" size={20} color="#fff" /> Call {phone}</a>}
      {sent ? (
        <Notice kind="ok">Reception has been told. Someone will call or visit your room shortly.</Notice>
      ) : (
        <>
          <Label>{phone ? 'Or ask reception to get in touch' : 'Ask reception to get in touch'}</Label>
          <input aria-label="Message" style={{ ...sh.input, minHeight: 50, fontSize: 15, marginBottom: 12 }} maxLength={200} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="What is it about? (optional)" />
          {getSession() ? <input tabIndex={-1} autoComplete="off" aria-hidden="true" style={{ position: 'absolute', left: '-9999px', height: 0, width: 0, opacity: 0 }} value={website} onChange={(e) => setWebsite(e.target.value)} name="website" /> : null}
          {!getSession() && <Field id="rc-sur" label="Your surname (as on your booking)"><input id="rc-sur" style={sh.input} autoComplete="family-name" value={surname} onChange={(e) => { setSurname(e.target.value); keepSurname(e.target.value) }} /></Field>}
          {err && <Notice kind="err">{err}</Notice>}
        </>
      )}
    </Screen>
  )
}

/** Wifi, check-out time and the hotel's own notes. */
export function InfoView({ menu, onBack }) {
  const i = menu.info || {}
  const [icon, bg, fg] = KIND.info
  const row = (k, v, ic) => v ? (
    <div key={k} style={{ display: 'flex', gap: 12, alignItems: 'center', padding: '12px 0', borderTop: `1px solid ${LINE}` }}>
      <Tile n={ic || 'info'} bg="#F1EDE4" color={INK} size={38} />
      <div style={{ minWidth: 0 }}><div style={{ fontSize: 12, color: MUTE, fontWeight: 700 }}>{k}</div><div style={{ fontWeight: 800, fontSize: 16, wordBreak: 'break-word' }}>{v}</div></div>
    </div>) : null
  const first = (nodes) => nodes.filter(Boolean)
  const rows = first([row('Wifi', i.wifi_name, 'wifi'), row('Wifi password', i.wifi_password, 'lock'), row('Check-out', i.checkout_time, 'clock'), row('Reception', i.reception_phone ? <a href={tel(i.reception_phone)} style={{ color: ACC }}>{i.reception_phone}</a> : '', 'phone'), ...(i.items || []).map((n) => row(n.title, n.text, 'info'))])
  return (
    <Screen>
      <TopBar title="Hotel info" sub={menu.property} onBack={onBack} right={<Tile n={icon} bg={bg} color={fg} size={44} />} />
      <div style={{ ...sh.card, padding: '4px 16px' }}>
        {rows.length ? rows.map((r, idx) => (idx === 0 ? <div key={r.key} style={{ marginTop: -1 }}>{r}</div> : r)) : <div style={{ padding: '12px 0', color: MUTE }}>The hotel has not added any notes yet. Please call reception.</div>}
      </div>
      <Foot>Need something else? Go back and choose Call reception.</Foot>
    </Screen>
  )
}

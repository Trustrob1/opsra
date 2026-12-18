/**
 * frontend/src/pages/GuestServices.jsx
 * HOSP-9b - what a guest can ask for from the QR code in their room besides food: the hotel's own services (laundry, car wash, ...),
 * housekeeping (towels, a clean room) and problem reports. Services and housekeeping requests wait for staff and can be followed on
 * /room/request/:token; a problem report goes straight to the housekeeping problems list. Money travels as kobo.
 */
import { useCallback, useEffect, useState } from 'react'
import { ui } from './GuestMenu'
import { placeGuestRequest, getGuestRequest, cancelGuestRequest, callReception, stayError } from '../services/stay.service'

const { NAVY, BLUE, GREY, LINE, RED, shell, page, card, primary, ghost, input, stepBtn, linkBtn, naira } = ui
const PICKUPS = [['now', 'Now'], ['this_evening', 'This evening'], ['tomorrow', 'Tomorrow']]
const chip = (on) => ({ padding: '10px 14px', minHeight: 44, borderRadius: 999, fontSize: 14, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit', border: `1px solid ${on ? NAVY : '#D5DAE3'}`, background: on ? NAVY : '#fff', color: on ? '#fff' : NAVY })

const getSurname = () => { try { return sessionStorage.getItem('rs_surname') || '' } catch { return '' } }
const keepSurname = (v) => { try { sessionStorage.setItem('rs_surname', v) } catch { /* private mode */ } }
const getSession = () => { try { return sessionStorage.getItem('rs_session') || '' } catch { return '' } }      // ROOM-GATE-1: set by the room page once the guest has entered

function Title({ a, b }) {
  return <div style={{ fontSize: 28, lineHeight: 1.05, margin: '6px 0 6px' }}><span style={{ fontWeight: 300 }}>{a} </span><span style={{ fontWeight: 900 }}>{b}</span></div>
}

function Bar({ label, right, onClick, enabled }) {
  return (
    <div style={{ position: 'fixed', left: 0, right: 0, bottom: 0, padding: '10px 18px 16px', background: 'linear-gradient(180deg,rgba(234,237,240,0),#EAEDF0 40%)' }}>
      <div style={{ maxWidth: 460, margin: '0 auto' }}>
        <button type="button" style={{ ...primary, display: 'flex', justifyContent: 'space-between', alignItems: 'center', opacity: enabled ? 1 : 0.5 }} disabled={!enabled} onClick={onClick}><span>{label}</span><span>{right}</span></button>
      </div>
    </div>
  )
}

/** The part every form shares: surname, honeypot, error. */
function Who({ surname, setSurname, website, setWebsite, err }) {
  const entered = !!getSession()
  return (
    <div style={entered && !err ? { position: 'relative' } : card}>
      {!entered && <label htmlFor="gs-sur" style={{ fontWeight: 700, display: 'block' }}>Your surname (as on your booking)</label>}
      {!entered && <input id="gs-sur" style={input} autoComplete="family-name" value={surname} onChange={(e) => { setSurname(e.target.value); keepSurname(e.target.value) }} />}
      <input tabIndex={-1} autoComplete="off" aria-hidden="true" style={{ position: 'absolute', left: '-9999px', height: 0, width: 0, opacity: 0 }} value={website} onChange={(e) => setWebsite(e.target.value)} name="website" />
      {err && <div role="alert" style={{ color: RED, marginTop: 10 }}>{err}</div>}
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
      if (r.token) { window.location.assign(`/room/request/${r.token}`); return }
      onSent(r)
    } catch (e) { setErr(stayError(e)) } finally { setBusy(false) }
  }
  return { surname, setSurname, website, setWebsite, err, busy, send }
}

/** Laundry, car wash or any other service the hotel has switched on. */
export function ServiceForm({ code, service, onBack }) {
  const f = useForm(code, () => {})
  const [qty, setQty] = useState({})
  const [option, setOption] = useState(service.options?.[0] || '')
  const [pickup, setPickup] = useState('now')
  const [plate, setPlate] = useState('')
  const [note, setNote] = useState('')
  const picked = (service.items || []).filter((i) => qty[i.name] > 0)
  const count = picked.reduce((s, i) => s + qty[i.name], 0)
  const total = service.price_mode === 'per_item' ? picked.reduce((s, i) => s + i.price_kobo * qty[i.name], 0) : service.price_mode === 'flat' ? service.flat_price_kobo : 0
  const ready = !f.busy && f.surname.trim().length >= 2 && (service.price_mode !== 'per_item' || count > 0) && (!service.asks_plate || plate.trim().length >= 2)
  const words = service.name.split(' ')
  const bump = (n, d) => setQty((q) => ({ ...q, [n]: Math.max(0, Math.min(30, (q[n] || 0) + d)) }))
  return (
    <div style={page}><div style={shell}>
      <button type="button" style={{ ...linkBtn, color: GREY }} onClick={onBack}>‹ Home</button>
      <Title a={words.length > 1 ? words[0] : ''} b={words.length > 1 ? words.slice(1).join(' ').toUpperCase() : service.name.toUpperCase()} />
      {service.description && <p style={{ color: GREY, margin: '0 0 12px' }}>{service.description}</p>}
      {service.options?.length > 0 && <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', margin: '0 0 12px' }}>{service.options.map((o) => <button key={o} type="button" style={chip(option === o)} aria-pressed={option === o} onClick={() => setOption(o)}>{o}</button>)}</div>}
      {service.price_mode === 'per_item' && (
        <div style={card}>
          {service.items.map((i, idx) => (
            <div key={i.name} style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 56, borderTop: idx ? `1px solid ${LINE}` : 0 }}>
              <div style={{ flex: 1 }}><div style={{ fontWeight: 700 }}>{i.name}</div><div style={{ fontSize: 13, color: GREY }}>{naira(i.price_kobo)} each</div></div>
              <button type="button" style={stepBtn} aria-label={`Remove one ${i.name}`} onClick={() => bump(i.name, -1)}>−</button>
              <span style={{ minWidth: 22, textAlign: 'center', fontWeight: 700 }}>{qty[i.name] || 0}</span>
              <button type="button" style={{ ...stepBtn, background: BLUE, color: '#fff', borderColor: BLUE }} aria-label={`Add one ${i.name}`} onClick={() => bump(i.name, 1)}>+</button>
            </div>
          ))}
        </div>
      )}
      {service.price_mode === 'flat' && <div style={{ ...card, fontWeight: 800, fontSize: 18 }}>{naira(service.flat_price_kobo)}</div>}
      {service.price_mode === 'on_request' && <div style={{ ...card, color: GREY }}>The team will tell you the price before it is added to your bill.</div>}
      {service.asks_plate && (
        <div style={card}>
          <label htmlFor="gs-plate" style={{ fontWeight: 700, display: 'block' }}>Car plate number</label>
          <input id="gs-plate" style={input} maxLength={14} value={plate} onChange={(e) => setPlate(e.target.value)} />
        </div>
      )}
      <div style={card}>
        <div style={{ fontWeight: 700, marginBottom: 8 }}>When should we come?</div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>{PICKUPS.map(([v, l]) => <button key={v} type="button" style={chip(pickup === v)} aria-pressed={pickup === v} onClick={() => setPickup(v)}>{l}</button>)}</div>
        <input aria-label="Note" style={{ ...input, marginTop: 12 }} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note, for example: starch the shirts" />
      </div>
      <Who {...f} />
      <p style={{ color: GREY, fontSize: 12 }}>The front desk confirms it and adds it to your room bill when it is done.</p>
      <Bar label={f.busy ? 'Sending…' : 'Send request'} right={service.price_mode === 'on_request' ? '' : naira(total)} enabled={ready}
        onClick={() => f.send({ kind: 'service', service_id: service.id, option: option || null, pickup, plate: service.asks_plate ? plate : null, note: note.trim() || null, lines: service.price_mode === 'per_item' ? picked.map((i) => ({ name: i.name, quantity: qty[i.name] })) : null })} />
    </div></div>
  )
}

/** Towels, pillows, toiletries or a clean room. */
export function HousekeepingForm({ code, menu, onBack }) {
  const f = useForm(code, () => {})
  const [type, setType] = useState(menu.housekeeping?.[0]?.key || '')
  const [quantity, setQuantity] = useState(1)
  const [note, setNote] = useState('')
  const ready = !f.busy && type && f.surname.trim().length >= 2
  return (
    <div style={page}><div style={shell}>
      <button type="button" style={{ ...linkBtn, color: GREY }} onClick={onBack}>‹ Home</button>
      <Title a="HOUSE" b="KEEPING" />
      <p style={{ color: GREY, margin: '0 0 12px' }}>What do you need in your room?</p>
      <div style={card}>
        {(menu.housekeeping || []).map((h, i) => (
          <label key={h.key} style={{ display: 'flex', gap: 10, alignItems: 'center', minHeight: 48, borderTop: i ? `1px solid ${LINE}` : 0 }}>
            <input type="radio" name="hk" checked={type === h.key} onChange={() => setType(h.key)} /> {h.label}
          </label>
        ))}
      </div>
      {type && type !== 'clean_room' && (
        <div style={{ ...card, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={{ fontWeight: 700 }}>How many?</span>
          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <button type="button" style={stepBtn} aria-label="One fewer" onClick={() => setQuantity((q) => Math.max(1, q - 1))}>−</button>
            <b style={{ minWidth: 22, textAlign: 'center' }}>{quantity}</b>
            <button type="button" style={{ ...stepBtn, background: BLUE, color: '#fff', borderColor: BLUE }} aria-label="One more" onClick={() => setQuantity((q) => Math.min(5, q + 1))}>+</button>
          </span>
        </div>
      )}
      <div style={card}><input aria-label="Note" style={input} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (optional)" /></div>
      <Who {...f} />
      <Bar label={f.busy ? 'Sending…' : 'Send request'} right="" enabled={ready} onClick={() => f.send({ kind: 'housekeeping', hk_type: type, quantity: type === 'clean_room' ? null : quantity, note: note.trim() || null })} />
    </div></div>
  )
}

/** Something is wrong in the room. Goes straight onto the housekeeping problems list. */
export function ProblemForm({ code, menu, onBack }) {
  const [sent, setSent] = useState(false)
  const f = useForm(code, () => setSent(true))
  const [cat, setCat] = useState('')
  const [note, setNote] = useState('')
  const ready = !f.busy && cat && f.surname.trim().length >= 2
  if (sent) {
    return (
      <div style={page}><div style={shell}>
        <Title a="THANK" b="YOU" />
        <div style={card}>We have told the team about the problem in your room. If it is urgent, please also call reception.</div>
        <button type="button" style={ghost} onClick={onBack}>Back to home</button>
      </div></div>
    )
  }
  return (
    <div style={page}><div style={shell}>
      <button type="button" style={{ ...linkBtn, color: GREY }} onClick={onBack}>‹ Home</button>
      <Title a="REPORT A" b="PROBLEM" />
      <p style={{ color: GREY, margin: '0 0 12px' }}>What is wrong?</p>
      <div style={card}>
        {(menu.problems || []).map((p, i) => (
          <label key={p.key} style={{ display: 'flex', gap: 10, alignItems: 'center', minHeight: 48, borderTop: i ? `1px solid ${LINE}` : 0 }}>
            <input type="radio" name="pb" checked={cat === p.key} onChange={() => setCat(p.key)} /> {p.label}
          </label>
        ))}
      </div>
      <div style={card}><input aria-label="Details" style={input} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Tell us more (optional)" /></div>
      <Who {...f} />
      <Bar label={f.busy ? 'Sending…' : 'Report it'} right="" enabled={ready} onClick={() => f.send({ kind: 'problem', category: cat, note: note.trim() || null })} />
    </div></div>
  )
}

const STATUS = {
  waiting: ['Request received', 'The team will pick it up shortly. This page updates by itself.'],
  confirmed: ['On it', 'The team has accepted your request.'],
  done: ['Done', ''],
  declined: ['Sorry, we could not do this', ''],
  cancelled: ['Request cancelled', 'Nothing will be done.'],
}

/** Follow one request. */
export function RequestTrack({ token }) {
  const [r, setR] = useState(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => { getGuestRequest(token).then(setR).catch((e) => setErr(stayError(e, 'We could not find this request.'))) }, [token])
  useEffect(() => { load(); const t = setInterval(() => { if (document.visibilityState === 'visible') load() }, 6000); return () => clearInterval(t) }, [load])
  const cancel = async () => { setBusy(true); setErr(''); try { await cancelGuestRequest(token); load() } catch (e) { setErr(stayError(e)) } finally { setBusy(false) } }
  if (!r) return <div style={page}><div style={shell}>{err ? <div style={card} role="alert">{err}</div> : 'Loading…'}</div></div>
  const [title, line] = STATUS[r.status] || ['Your request', '']
  const [first, ...rest] = title.split(' ')
  const detail = r.status === 'declined' ? r.reason : r.status === 'done' && r.total_kobo > 0 ? `${naira(r.total_kobo)} has been added to your room bill.` : line
  return (
    <div style={page}><div style={shell} aria-live="polite">
      <div style={{ fontSize: 28, lineHeight: 1.05, margin: '8px 0 6px' }}><span style={{ fontWeight: 300 }}>{first} </span><span style={{ fontWeight: 900 }}>{rest.join(' ')}</span></div>
      <p style={{ color: GREY, margin: '0 0 14px' }}>{detail}</p>
      <div style={card}>
        <div style={{ fontWeight: 800 }}>{r.title}</div>
        {r.option && <div style={{ color: GREY, fontSize: 14 }}>{r.option}</div>}
        {r.plate && <div style={{ color: GREY, fontSize: 14 }}>Car: {r.plate}</div>}
        {r.pickup && <div style={{ color: GREY, fontSize: 14 }}>When: {r.pickup}</div>}
        {r.lines.map((l, i) => <div key={i} style={{ padding: '3px 0' }}>{l.quantity} × {l.name}</div>)}
        {r.total_kobo > 0 && <div style={{ marginTop: 8, paddingTop: 8, borderTop: `1px solid ${LINE}`, fontWeight: 800, display: 'flex', justifyContent: 'space-between' }}><span>Added to your room bill when done</span><span>{naira(r.total_kobo)}</span></div>}
      </div>
      {err && <div role="alert" style={{ color: RED, marginBottom: 10 }}>{err}</div>}
      {r.can_cancel && <button type="button" style={{ ...ghost, color: RED, opacity: busy ? 0.6 : 1 }} disabled={busy} onClick={cancel}>{busy ? 'Cancelling…' : 'Cancel this request'}</button>}
    </div></div>
  )
}

const tel = (p) => `tel:${String(p).replace(/[^\d+]/g, '')}`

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
  return (
    <div style={page}><div style={shell}>
      <button type="button" style={{ ...linkBtn, color: GREY }} onClick={onBack}>‹ Home</button>
      <Title a="CALL" b="RECEPTION" />
      {phone && <a href={tel(phone)} style={{ ...primary, display: 'block', textAlign: 'center', textDecoration: 'none', marginBottom: 12 }}>Call {phone}</a>}
      {sent ? (
        <div style={card} role="status">Reception has been told. Someone will call or visit your room shortly.</div>
      ) : (
        <>
          <p style={{ color: GREY, margin: '0 0 10px' }}>{phone ? 'Or ask reception to get in touch with you.' : 'Ask reception to get in touch with you.'}</p>
          <div style={card}><input aria-label="Message" style={input} maxLength={200} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="What is it about? (optional)" /></div>
          <Who surname={surname} setSurname={setSurname} website={website} setWebsite={setWebsite} err={err} />
          <Bar label={busy ? 'Sending…' : 'Ask reception to call me'} right="" enabled={ready} onClick={send} />
        </>
      )}
    </div></div>
  )
}

/** Wifi, check-out time and the hotel's own notes. */
export function InfoView({ menu, onBack }) {
  const i = menu.info || {}
  const row = (k, v) => v ? <div key={k} style={{ padding: '10px 0', borderTop: `1px solid ${LINE}` }}><div style={{ fontSize: 12, color: GREY, textTransform: 'uppercase', letterSpacing: 0.5 }}>{k}</div><div style={{ fontWeight: 700, fontSize: 16, wordBreak: 'break-word' }}>{v}</div></div> : null
  return (
    <div style={page}><div style={shell}>
      <button type="button" style={{ ...linkBtn, color: GREY }} onClick={onBack}>‹ Home</button>
      <Title a="HOTEL" b="INFO" />
      <div style={card}>
        {row('Wifi', i.wifi_name)}
        {row('Wifi password', i.wifi_password)}
        {row('Check-out', i.checkout_time)}
        {row('Reception', i.reception_phone ? <a href={tel(i.reception_phone)} style={{ color: BLUE }}>{i.reception_phone}</a> : '')}
        {(i.items || []).map((n) => row(n.title, n.text))}
      </div>
    </div></div>
  )
}

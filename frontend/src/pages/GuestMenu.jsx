/**
 * frontend/src/pages/GuestMenu.jsx
 * HOSP-9a - the guest-facing menu shared by the room QR page (/room/:code) and the restaurant table QR page (/table/:code).
 * Flow: pick a dish (big plate, thumbnail strip, "See all" list) -> View order (change, remove, cancel, choose how to pay) -> send -> follow the order.
 * No login. Money travels as kobo. Every order waits for the hotel team to confirm it.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { getRoomOrder, cancelRoomOrder, callWaiter, stayError } from '../services/stay.service'

const naira = (k) => `₦${(Number(k || 0) / 100).toLocaleString('en-NG', { maximumFractionDigits: 2 })}`
const NAVY = '#14213D'
const BLUE = '#1E4FD8'
const GREY = '#5B6270'
const LINE = '#E3E6EC'
const RED = '#C0392B'
const font = "Inter, system-ui, -apple-system, 'Segoe UI', sans-serif"
const page = { minHeight: '100vh', background: 'linear-gradient(160deg,#F4F1EE 0%,#EAEDF0 60%)', fontFamily: font, color: NAVY }
const shell = { maxWidth: 460, margin: '0 auto', padding: '16px 18px 130px', boxSizing: 'border-box' }
const card = { background: '#fff', border: `1px solid ${LINE}`, borderRadius: 16, padding: 12, marginBottom: 10 }
const primary = { background: BLUE, color: '#fff', border: 0, borderRadius: 16, minHeight: 52, padding: '0 18px', fontWeight: 700, fontSize: 16, cursor: 'pointer', width: '100%', fontFamily: 'inherit' }
const ghost = { background: '#fff', color: NAVY, border: '1px solid #D5DAE3', borderRadius: 14, minHeight: 48, padding: '0 16px', fontWeight: 700, fontSize: 15, cursor: 'pointer', width: '100%', fontFamily: 'inherit' }
const input = { width: '100%', minHeight: 46, border: '1px solid #D5DAE3', borderRadius: 12, padding: '0 12px', fontSize: 16, boxSizing: 'border-box', fontFamily: 'inherit', background: '#fff' }
const stepBtn = { width: 44, height: 44, borderRadius: 12, border: '1px solid #D5DAE3', background: '#fff', fontSize: 20, cursor: 'pointer', fontFamily: 'inherit', color: NAVY }
const linkBtn = { background: 'none', border: 0, cursor: 'pointer', fontFamily: 'inherit', fontSize: 14, fontWeight: 700, minHeight: 44, padding: '0 4px' }
const tint = ['#F3E9DC', '#E6EEE6', '#F1E3E3', '#E4E9F2']
// eslint-disable-next-line react-refresh/only-export-components
export const ui = { NAVY, BLUE, GREY, LINE, RED, page, shell, card, primary, ghost, input, stepBtn, linkBtn, naira }

const split = (name) => { const w = String(name || '').trim().split(/\s+/); return w.length < 2 ? ['', w[0] || ''] : [w[0], w.slice(1).join(' ')] }

function Plate({ item, size, shadow }) {
  const base = { width: size, height: size, borderRadius: '50%', flex: `0 0 ${size}px`, boxShadow: shadow ? '0 24px 40px rgba(20,33,61,.22)' : 'none', overflow: 'hidden' }
  if (item.photo) return <img src={item.photo} alt="" style={{ ...base, objectFit: 'cover' }} />
  const n = String(item.name || '?')
  return <div aria-hidden="true" style={{ ...base, background: tint[n.length % 4], display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, fontSize: size / 3, color: GREY }}>{n.charAt(0).toUpperCase()}</div>
}

function Stepper({ n, name, onMinus, onPlus }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
      <button type="button" style={stepBtn} aria-label={`Remove one ${name}`} onClick={onMinus}>−</button>
      <span style={{ minWidth: 22, textAlign: 'center', fontWeight: 700 }} aria-live="polite">{n}</span>
      <button type="button" style={{ ...stepBtn, background: BLUE, color: '#fff', borderColor: BLUE }} aria-label={`Add one ${name}`} onClick={onPlus}>+</button>
    </div>
  )
}

/** Two one-tap buttons on a restaurant table page: call a waiter, ask for the bill. Remembers the table code so the tracking page can offer them too. */
export function CallBar({ code }) {
  const [sent, setSent] = useState({})
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const ring = async (kind) => {
    setBusy(kind); setErr('')
    try {
      await callWaiter(code, { kind })
      setSent((x) => ({ ...x, [kind]: true }))
      setTimeout(() => setSent((x) => ({ ...x, [kind]: false })), 90000)
    } catch (e) { setErr(stayError(e)) } finally { setBusy('') }
  }
  const one = (kind, label, done) => (
    <button type="button" disabled={!!busy || sent[kind]} onClick={() => ring(kind)} aria-live="polite"
      style={{ flex: 1, minHeight: 44, borderRadius: 999, border: `1px solid ${sent[kind] ? '#0F8A63' : '#D5DAE3'}`, background: sent[kind] ? '#E3F4EE' : '#fff', color: sent[kind] ? '#0F8A63' : NAVY, fontWeight: 700, fontSize: 14, fontFamily: 'inherit', cursor: 'pointer' }}>
      {sent[kind] ? done : busy === kind ? 'Sending…' : label}
    </button>
  )
  return (
    <div style={{ margin: '12px 0' }}>
      <div style={{ display: 'flex', gap: 8 }}>{one('waiter', 'Call a waiter', 'A waiter is coming')}{one('bill', 'Ask for the bill', 'Bill is on its way')}</div>
      {err && <div role="alert" style={{ color: RED, fontSize: 13, marginTop: 6 }}>{err}</div>}
    </div>
  )
}

const STATUS = {
  awaiting_payment: ['Waiting for your payment', 'Finish paying on Paystack and this page updates by itself.'],
  waiting: ['Order received', 'The team is confirming it. This page updates by itself.'],
  confirmed: ['Confirmed', 'Your order is with the kitchen or bar.'],
  declined: ['Sorry, we could not take this order', ''],
  cancelled: ['Order cancelled', 'Nothing will be prepared.'],
}

/** Follow one order. Shared by both pages. */
const tableCode = () => { try { return sessionStorage.getItem('rs_table') || '' } catch { return '' } }

export function OrderTrack({ orderToken, onMore }) {
  const [o, setO] = useState(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => { getRoomOrder(orderToken).then(setO).catch((e) => setErr(stayError(e, 'We could not find this order.'))) }, [orderToken])
  useEffect(() => { load(); const t = setInterval(() => { if (document.visibilityState === 'visible') load() }, 6000); return () => clearInterval(t) }, [load])
  const cancel = async () => {
    setBusy(true); setErr('')
    try { await cancelRoomOrder(orderToken); load() } catch (e) { setErr(stayError(e)) } finally { setBusy(false) }
  }
  if (!o) return err ? <div style={card} role="alert">{err}</div> : <div style={card}>Loading…</div>
  const [title, line] = STATUS[o.status] || ['Your order', '']
  const where = o.source === 'table' ? `We bring it to ${o.table || 'your table'}.` : 'It will be brought to your room.'
  const rank = { received: 1, preparing: 2, ready: 3, served: 4 }[o.progress] || 0
  const table = o.source === 'table'
  const steps = o.status === 'confirmed' && rank > 0
    ? [['Order confirmed', true], ['Sent to the kitchen or bar', rank >= 1], ['Being prepared', rank >= 2], [table ? 'Ready, coming to your table' : 'Ready, on its way to your room', rank >= 3], ['Served. Enjoy!', rank >= 4]]
    : [['Received', true], ['Confirmed by the team', o.status === 'confirmed'], [table ? 'On its way to you' : 'On its way to your room', false]]
  const now = steps.findIndex(([, done]) => !done)
  const kitchenLine = { received: 'Your order is with the kitchen or bar.', preparing: 'It is being prepared now.', ready: table ? 'It is ready and coming to your table.' : 'It is ready and on its way to your room.', served: 'Served. Enjoy!' }[o.progress]
  const paid = o.pay === 'room' ? 'charged to your room' : o.pay === 'paystack' ? 'paid online' : o.pay === 'counter' ? 'pay at the counter' : 'pay at the table'
  return (
    <div aria-live="polite">
      <div style={{ fontSize: 28, lineHeight: 1.05, margin: '8px 0 6px' }}>{title.split(' ').slice(0, 1).map((w) => <span key={w} style={{ fontWeight: 300 }}>{w} </span>)}<span style={{ fontWeight: 900 }}>{title.split(' ').slice(1).join(' ')}</span></div>
      <p style={{ color: GREY, margin: '0 0 14px' }}>{o.status === 'declined' ? `${o.reason || ''}${o.refund ? ' Your payment has been refunded.' : ''}` : o.status === 'cancelled' ? `${line}${o.refund ? ' Your payment has been refunded.' : ''}` : o.status === 'confirmed' && kitchenLine ? kitchenLine : `${line} ${o.status === 'confirmed' ? where : ''}`}</p>
      {(o.status === 'waiting' || o.status === 'confirmed') && (
        <div style={{ margin: '0 0 14px' }}>
          {steps.map(([s, done], i) => {
            const cur = i === (o.status === 'waiting' ? 1 : now)
            return (
              <div key={s} style={{ display: 'flex', alignItems: 'center', gap: 12, minHeight: 34 }}>
                <span aria-hidden="true" style={{ width: 22, height: 22, borderRadius: '50%', background: done ? '#0F8A63' : cur ? BLUE : '#fff', border: done ? 0 : `2px solid ${cur ? BLUE : '#D5DAE3'}`, color: '#fff', fontSize: 12, display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: cur && !done ? '0 0 0 5px #D6E0FB' : 'none' }}>{done ? '✓' : ''}</span>
                <span style={{ fontWeight: 700, color: done || cur ? NAVY : '#8A90A0' }}>{s}</span>
              </div>
            )
          })}
        </div>
      )}
      <div style={card}>
        {o.lines.map((l, i) => <div key={i} style={{ display: 'flex', justifyContent: 'space-between', padding: '3px 0' }}><span>{l.quantity} × {l.name}</span></div>)}
        <div style={{ marginTop: 8, paddingTop: 8, borderTop: `1px solid ${LINE}`, fontWeight: 800, display: 'flex', justifyContent: 'space-between' }}><span>{paid}</span><span>{naira(o.total_kobo)}</span></div>
      </div>
      {err && <div role="alert" style={{ color: RED, marginBottom: 10 }}>{err}</div>}
      {o.can_cancel && <button type="button" style={{ ...ghost, color: RED, marginBottom: 10, opacity: busy ? 0.6 : 1 }} disabled={busy} onClick={cancel}>{busy ? 'Cancelling…' : 'Cancel this order'}</button>}
      {table && tableCode() && o.status !== 'cancelled' && o.status !== 'declined' && <CallBar code={tableCode()} />}
      {onMore && <button type="button" style={ghost} onClick={onMore}>Order something else</button>}
    </div>
  )
}

/**
 * mode: 'room' | 'table'. menu: { property, table?, items[], can_pay_online? }. onPlace(payload) resolves { token, pay_url? }.
 */
export default function GuestMenu({ mode, menu, onPlace, onHome, code }) {
  const items = useMemo(() => menu.items || [], [menu])
  const cats = useMemo(() => [...new Set(items.map((i) => i.category || 'Menu'))], [items])
  const [view, setView] = useState('hero')
  const [cat, setCat] = useState(cats[0] || '')
  const [focus, setFocus] = useState(items[0]?.id || '')
  const [qty, setQty] = useState({})
  const [notes, setNotes] = useState({})
  const [name, setName] = useState('')
  const entered = mode === 'room' && !!menu.stay                                         // ROOM-GATE-1: already verified at the gate, no surname box
  const [surname, setSurname] = useState(entered ? (menu.stay.guest_name || '').split(' ').slice(-1)[0] : '')
  const [room, setRoom] = useState('')
  const [pay, setPay] = useState(mode === 'room' ? 'room' : 'table')
  const [website, setWebsite] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const inCat = useMemo(() => items.filter((i) => (i.category || 'Menu') === cat), [items, cat])
  const hero = items.find((i) => i.id === focus) || inCat[0] || items[0]
  const picked = useMemo(() => items.filter((i) => qty[i.id] > 0), [items, qty])
  const count = picked.reduce((s, i) => s + qty[i.id], 0)
  const total = picked.reduce((s, i) => s + i.price_kobo * qty[i.id], 0)
  const bump = (id, n) => setQty((q) => ({ ...q, [id]: Math.max(0, Math.min(10, (q[id] || 0) + n)) }))
  const pickCat = (c) => { setCat(c); const first = items.find((i) => (i.category || 'Menu') === c); if (first) setFocus(first.id) }
  const where = mode === 'table' ? (menu.table || 'your table') : 'your room'
  const needsRoom = mode === 'table' && pay === 'room'
  const needsName = (mode === 'room' && !entered) || needsRoom
  const ready = !busy && count > 0 && (!needsName || surname.trim().length >= 2) && (!needsRoom || room.trim().length > 0)

  const send = async () => {
    setBusy(true); setErr('')
    try {
      const lines = picked.map((i) => ({ menu_item_id: i.id, quantity: qty[i.id], note: (notes[i.id] || '').trim() || null }))
      const body = mode === 'room' ? { surname: surname.trim(), pay, website, lines } : { pay, name: name.trim() || null, room: needsRoom ? room.trim() : null, surname: needsRoom ? surname.trim() : null, website, lines }
      const r = await onPlace(body)
      if (r.pay_url) { window.location.href = r.pay_url; return }
      window.location.assign(`/room/order/${r.token}`)
    } catch (e) { setErr(stayError(e)) } finally { setBusy(false) }
  }

  const bar = (label, onClick, enabled = true) => (
    <div style={{ position: 'fixed', left: 0, right: 0, bottom: 0, padding: '10px 18px 16px', background: 'linear-gradient(180deg,rgba(234,237,240,0),#EAEDF0 40%)' }}>
      <div style={{ maxWidth: 460, margin: '0 auto' }}>
        <button type="button" style={{ ...primary, display: 'flex', justifyContent: 'space-between', alignItems: 'center', opacity: enabled ? 1 : 0.5 }} disabled={!enabled} onClick={onClick}><span>{label}</span><span>{naira(total)}</span></button>
      </div>
    </div>
  )

  if (items.length === 0) return <div style={page}><div style={shell}><div style={card}>{mode === 'table' ? 'The menu is not available right now. Please ask a waiter.' : 'Room service is not available right now. Please call reception.'}</div></div></div>

  if (view === 'order') {
    return (
      <div style={page}><div style={shell}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <button type="button" style={{ ...linkBtn, color: GREY }} onClick={() => setView('hero')}>‹ Keep browsing</button>
          {count > 0 && <button type="button" style={{ ...linkBtn, color: RED }} onClick={() => { setQty({}); setNotes({}); setView('hero') }}>Cancel order</button>}
        </div>
        <div style={{ fontSize: 28, lineHeight: 1.05, margin: '6px 0 4px' }}><span style={{ fontWeight: 300 }}>YOUR </span><span style={{ fontWeight: 900 }}>ORDER</span></div>
        <p style={{ color: GREY, margin: '0 0 12px', fontSize: 14 }}>{mode === 'table' ? `${menu.table || 'Your table'} · we bring it to you.` : 'Check everything before you send it.'}</p>
        {count === 0 && <div style={card}>Your order is empty. <button type="button" style={{ ...linkBtn, color: BLUE }} onClick={() => setView('hero')}>Choose something</button></div>}
        {picked.map((i) => (
          <div key={i.id} style={{ ...card, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <Plate item={i} size={48} />
              <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontWeight: 700 }}>{i.name}</div><div style={{ fontSize: 13, color: GREY }}>{naira(i.price_kobo)} each</div></div>
              <div style={{ fontWeight: 800 }}>{naira(i.price_kobo * qty[i.id])}</div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <Stepper n={qty[i.id]} name={i.name} onMinus={() => bump(i.id, -1)} onPlus={() => bump(i.id, 1)} />
              <button type="button" style={{ ...linkBtn, color: RED }} onClick={() => setQty((q) => ({ ...q, [i.id]: 0 }))}>Remove</button>
            </div>
            <input aria-label={`Note for ${i.name}`} style={{ ...input, minHeight: 40, background: '#F5F6F8', fontSize: 14 }} maxLength={120} value={notes[i.id] || ''} onChange={(e) => setNotes((n) => ({ ...n, [i.id]: e.target.value }))} placeholder="Note, for example: less pepper" />
          </div>
        ))}
        {count > 0 && (
          <div style={card}>
            {mode === 'table' && (
              <>
                <label htmlFor="gm-name" style={{ fontWeight: 700, display: 'block' }}>Your name (so we know who to call)</label>
                <input id="gm-name" style={input} maxLength={40} autoComplete="given-name" value={name} onChange={(e) => setName(e.target.value)} />
                <div style={{ fontWeight: 700, margin: '14px 0 4px' }}>How would you like to pay?</div>
                {[['table', 'Pay at the table'], ['counter', 'Pay at the counter'], ['room', 'Charge to my room']].map(([v, l]) => (
                  <label key={v} style={{ display: 'flex', gap: 8, alignItems: 'center', minHeight: 44 }}><input type="radio" name="pay" checked={pay === v} onChange={() => setPay(v)} /> {l}</label>
                ))}
                {needsRoom && <div style={{ background: '#E8EEFD', borderRadius: 12, padding: 12, marginTop: 6, fontSize: 14 }}>
                  <label htmlFor="gm-room" style={{ fontWeight: 700, display: 'block' }}>Room number</label>
                  <input id="gm-room" style={input} maxLength={20} value={room} onChange={(e) => setRoom(e.target.value)} inputMode="numeric" />
                  <label htmlFor="gm-sur" style={{ fontWeight: 700, display: 'block', marginTop: 10 }}>Surname on your booking</label>
                  <input id="gm-sur" style={input} autoComplete="family-name" value={surname} onChange={(e) => setSurname(e.target.value)} />
                </div>}
              </>
            )}
            {mode === 'room' && (
              <>
                {!entered && <label htmlFor="gm-sur2" style={{ fontWeight: 700, display: 'block' }}>Your surname (as on your booking)</label>}
                {!entered && <input id="gm-sur2" style={input} autoComplete="family-name" value={surname} onChange={(e) => setSurname(e.target.value)} />}
                <div style={{ fontWeight: 700, margin: '14px 0 4px' }}>How would you like to pay?</div>
                <label style={{ display: 'flex', gap: 8, alignItems: 'center', minHeight: 44 }}><input type="radio" name="pay" checked={pay === 'room'} onChange={() => setPay('room')} /> Add it to my room bill</label>
                {menu.can_pay_online && <label style={{ display: 'flex', gap: 8, alignItems: 'center', minHeight: 44 }}><input type="radio" name="pay" checked={pay === 'paystack'} onChange={() => setPay('paystack')} /> Pay now with card or transfer</label>}
              </>
            )}
            <input tabIndex={-1} autoComplete="off" aria-hidden="true" style={{ position: 'absolute', left: '-9999px', height: 0, width: 0, opacity: 0 }} value={website} onChange={(e) => setWebsite(e.target.value)} name="website" />
            {err && <div role="alert" style={{ color: RED, marginTop: 10 }}>{err}</div>}
            <div style={{ color: GREY, fontSize: 12, marginTop: 10 }}>The team confirms before the kitchen starts. You can still cancel until then. Service charge or tax may be added.</div>
          </div>
        )}
        {count > 0 && bar(busy ? 'Sending…' : mode === 'room' && pay === 'paystack' ? 'Pay now' : 'Send order to the team', send, ready)}
      </div></div>
    )
  }

  if (view === 'list') {
    return (
      <div style={page}><div style={shell}>
        <button type="button" style={{ ...linkBtn, color: GREY }} onClick={() => setView('hero')}>‹ {mode === 'table' ? menu.table || 'Back' : 'Back'}</button>
        <div style={{ fontSize: 28, lineHeight: 1.05, margin: '6px 0 12px' }}><span style={{ fontWeight: 300 }}>OUR </span><span style={{ fontWeight: 900 }}>MENU</span></div>
        {cats.map((c) => (
          <div key={c} style={card}>
            <div style={{ fontWeight: 800, marginBottom: 6 }}>{c}</div>
            {items.filter((i) => (i.category || 'Menu') === c).map((i) => (
              <div key={i.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 0', borderTop: `1px solid ${LINE}` }}>
                <Plate item={i} size={52} />
                <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontWeight: 700 }}>{i.name}</div><div style={{ fontSize: 14, color: GREY }}>{naira(i.price_kobo)}</div></div>
                {qty[i.id] > 0 ? <Stepper n={qty[i.id]} name={i.name} onMinus={() => bump(i.id, -1)} onPlus={() => bump(i.id, 1)} /> : <button type="button" style={{ ...stepBtn, background: BLUE, color: '#fff', borderColor: BLUE }} aria-label={`Add ${i.name}`} onClick={() => bump(i.id, 1)}>+</button>}
              </div>
            ))}
          </div>
        ))}
        {bar(`View order · ${count} ${count === 1 ? 'item' : 'items'}`, () => setView('order'), count > 0)}
      </div></div>
    )
  }

  const [w1, w2] = split(hero?.name)
  return (
    <div style={page}><div style={shell}>
      {onHome && <button type="button" style={{ ...linkBtn, color: GREY, marginLeft: -4 }} onClick={onHome}>‹ Home</button>}
      <div style={{ fontSize: 13, color: GREY }}>{menu.property}{mode === 'table' ? <> · <b style={{ color: NAVY }}>{menu.table}</b></> : null}</div>
      <div style={{ fontSize: 28, lineHeight: 1.08, margin: '6px 0 0' }}>
        {mode === 'table' ? <><span style={{ fontWeight: 300 }}>Hungry?</span><br /><span style={{ fontWeight: 800 }}>Order from here</span></> : <><span style={{ fontWeight: 300 }}>Room</span><br /><span style={{ fontWeight: 800 }}>service</span></>}
      </div>
      {mode === 'table' && code && <CallBar code={code} />}
      {hero && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, margin: '18px 0 6px', minHeight: 220 }}>
          <div style={{ marginLeft: -44 }}><Plate item={hero} size={210} shadow /></div>
          <div style={{ flex: 1, minWidth: 0 }}>
            {w1 && <div style={{ fontSize: 22, fontWeight: 300, lineHeight: 1.05, textTransform: 'uppercase', wordBreak: 'break-word' }}>{w1}</div>}
            <div style={{ fontSize: 22, fontWeight: 900, lineHeight: 1.05, textTransform: 'uppercase', letterSpacing: -0.5, wordBreak: 'break-word' }}>{w2}</div>
            <div style={{ fontSize: 20, fontWeight: 900, margin: '10px 0' }}>{naira(hero.price_kobo)}</div>
            <Stepper n={qty[hero.id] || 0} name={hero.name} onMinus={() => bump(hero.id, -1)} onPlus={() => bump(hero.id, 1)} />
          </div>
        </div>
      )}
      <div style={{ display: 'flex', gap: 8, overflowX: 'auto', padding: '10px 2px 6px' }}>
        {inCat.map((i) => (
          <button key={i.id} type="button" onClick={() => setFocus(i.id)} aria-label={i.name} aria-pressed={hero?.id === i.id}
            style={{ flex: '0 0 72px', textAlign: 'center', fontSize: 11, padding: '6px 0', borderRadius: 14, border: 0, cursor: 'pointer', fontFamily: 'inherit', color: NAVY, background: hero?.id === i.id ? '#fff' : 'transparent', boxShadow: hero?.id === i.id ? '0 4px 12px rgba(20,33,61,.1)' : 'none' }}>
            <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 4 }}><Plate item={i} size={52} /></div>
            <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', padding: '0 4px' }}>{i.name}</div>
          </button>
        ))}
      </div>
      <div style={{ display: 'flex', justifyContent: 'center', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
        {cats.map((c) => <button key={c} type="button" onClick={() => pickCat(c)} aria-pressed={cat === c} style={{ ...linkBtn, fontWeight: cat === c ? 800 : 500, color: cat === c ? NAVY : GREY, minWidth: 44 }}>{c}</button>)}
        <button type="button" style={{ ...linkBtn, color: BLUE }} onClick={() => setView('list')}>See all</button>
      </div>
      <p style={{ color: GREY, fontSize: 12, textAlign: 'center', margin: '12px 0 0' }}>{mode === 'table' ? `We bring your order to ${where}.` : 'The team confirms every order before the kitchen starts.'}</p>
      {bar(`View order · ${count} ${count === 1 ? 'item' : 'items'}`, () => setView('order'), count > 0)}
    </div></div>
  )
}

/**
 * frontend/src/pages/GuestMenu.jsx
 * HOSP-9a / GUEST-UI-1 - the guest-facing menu shared by the room QR page (/room/:code) and the restaurant table QR page (/table/:code).
 * Flow: pick dishes (photo rows, category chips, a sheet for one dish with a note) -> Your order (change, remove, cancel, choose how to pay) -> send -> follow the order.
 * No login. Money travels as kobo. Every order waits for the hotel team to confirm it.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { getRoomOrder, cancelRoomOrder, callWaiter, stayError } from '../services/stay.service'
import { T, sh, Icon, Screen, TopBar, BottomBar, Chip, Stepper, Choice, Field, Notice, Photo, Label, Foot } from './guestKit'

const naira = (k) => `₦${(Number(k || 0) / 100).toLocaleString('en-NG', { maximumFractionDigits: 2 })}`
const { INK, MUTE, LINE, ACC, ACCS, BAD, GOOD, GOODS } = T
const shell = { ...sh.shell, padding: '16px 18px 150px' }
// Other guest pages (the driver trip page, the service forms) still read these names.
// eslint-disable-next-line react-refresh/only-export-components
export const ui = { NAVY: INK, BLUE: ACC, GREY: MUTE, LINE, RED: BAD, page: sh.page, shell, card: sh.card, primary: sh.primary, ghost: sh.ghost, input: sh.input, stepBtn: { width: 40, height: 40, borderRadius: 12, border: `1.5px solid ${LINE}`, background: '#fff', fontSize: 20, cursor: 'pointer', fontFamily: 'inherit', color: INK }, linkBtn: sh.link, naira }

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
      style={{ flex: 1, minHeight: 46, borderRadius: 999, border: `1.5px solid ${sent[kind] ? GOOD : LINE}`, background: sent[kind] ? GOODS : '#fff', color: sent[kind] ? GOOD : INK, fontWeight: 800, fontSize: 14, fontFamily: 'inherit', cursor: 'pointer' }}>
      {sent[kind] ? done : busy === kind ? 'Sending…' : label}
    </button>
  )
  return (
    <div style={{ margin: '4px 0 12px' }}>
      <div style={{ display: 'flex', gap: 8 }}>{one('waiter', 'Call a waiter', 'A waiter is coming')}{one('bill', 'Ask for the bill', 'Bill is on its way')}</div>
      {err && <div role="alert" style={{ color: BAD, fontSize: 13, marginTop: 6 }}>{err}</div>}
    </div>
  )
}

const STATUS = {
  awaiting_approval: ['Waiting for the room guest', 'We asked the guest in that room to say yes. This page updates by itself.'],
  awaiting_payment: ['Waiting for your payment', 'Finish paying on Paystack and this page updates by itself.'],
  waiting: ['Order received', 'The team is confirming it. This page updates by itself.'],
  confirmed: ['Confirmed', 'Your order is with the kitchen or bar.'],
  declined: ['Sorry, we could not take this order', ''],
  cancelled: ['Order cancelled', 'Nothing will be prepared.'],
}

const tableCode = () => { try { return sessionStorage.getItem('rs_table') || '' } catch { return '' } }

/** A vertical tracker: done steps are green ticks, the current one is blue, the rest are grey. */
function Steps({ steps, current }) {
  return (
    <div style={{ margin: '4px 0 14px' }}>
      {steps.map(([s, done], i) => {
        const cur = i === current && !done
        return (
          <div key={s} style={{ display: 'flex', gap: 14 }}>
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
              <span aria-hidden="true" style={{ width: 24, height: 24, borderRadius: '50%', background: done ? GOOD : cur ? ACC : '#fff', border: done ? 0 : `2px solid ${cur ? ACC : '#D3D6DC'}`, display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: cur ? `0 0 0 5px ${ACCS}` : 'none', flex: '0 0 auto' }}>{done && <Icon n="check" size={14} color="#fff" w={3} />}</span>
              {i < steps.length - 1 && <span style={{ width: 2, flex: 1, minHeight: 20, background: done ? GOOD : LINE }} />}
            </div>
            <div style={{ paddingBottom: 14, fontWeight: 800, fontSize: 15, color: done || cur ? INK : '#9AA0AC', paddingTop: 1 }}>{s}</div>
          </div>
        )
      })}
    </div>
  )
}

/** Follow one order. Shared by both pages. */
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
  if (!o) return err ? <div style={{ ...sh.card, marginTop: 24 }} role="alert">{err}</div> : <div style={{ ...sh.card, marginTop: 24 }}>Loading…</div>
  const [title, line] = STATUS[o.status] || (o.status === 'expired' ? ['The room guest did not answer', 'Nothing was charged. You can order again and pay another way.'] : ['Your order', ''])
  const where = o.source === 'table' ? `We bring it to ${o.table || 'your table'}.` : 'It will be brought to your room.'
  const rank = { received: 1, preparing: 2, ready: 3, served: 4 }[o.progress] || 0
  const table = o.source === 'table'
  const steps = o.status === 'confirmed' && rank > 0
    ? [['Order confirmed', true], ['Sent to the kitchen or bar', rank >= 1], ['Being prepared', rank >= 2], [table ? 'Ready, coming to your table' : 'Ready, on its way to your room', rank >= 3], ['Served. Enjoy!', rank >= 4]]
    : [['Received', true], ['Confirmed by the team', o.status === 'confirmed'], [table ? 'On its way to you' : 'On its way to your room', false]]
  const now = steps.findIndex(([, done]) => !done)
  const kitchenLine = { received: 'Your order is with the kitchen or bar.', preparing: 'It is being prepared now.', ready: table ? 'It is ready and coming to your table.' : 'It is ready and on its way to your room.', served: 'Served. Enjoy!' }[o.progress]
  const paid = o.pay === 'room' && asking ? 'Waiting to be charged to a room' : o.pay === 'room' ? 'Charged to your room' : o.pay === 'paystack' ? 'Paid online' : o.pay === 'counter' ? 'Pay at the counter' : 'Pay at the table'
  const bad = o.status === 'declined' || o.status === 'cancelled' || o.status === 'expired'
  const asking = o.status === 'awaiting_approval'
  return (
    <div aria-live="polite">
      <TopBar title={title} sub={table ? o.table : 'Room service'} />
      <p style={{ color: MUTE, margin: '0 2px 14px', lineHeight: 1.45 }}>{o.status === 'declined' ? `${o.reason || ''}${o.refund ? ' Your payment has been refunded.' : ''}` : o.status === 'cancelled' || o.status === 'expired' ? `${line}${o.refund ? ' Your payment has been refunded.' : ''}` : o.status === 'confirmed' && kitchenLine ? kitchenLine : `${line} ${o.status === 'confirmed' ? where : ''}`}</p>
      {(o.status === 'waiting' || o.status === 'confirmed') && <div style={sh.card}><Steps steps={steps} current={o.status === 'waiting' ? 1 : now} /></div>}
      {asking && <Notice kind="warn">We emailed the guest in that room. Nothing is charged unless they approve it{o.approval && o.approval.expires_at ? ` within 10 minutes` : ''}. You can cancel below.</Notice>}
      {bad && <Notice kind={o.status === 'declined' ? 'err' : 'warn'}>{o.status === 'declined' ? 'This order was not taken.' : o.status === 'expired' ? 'Nobody answered, so nothing was charged.' : 'This order was cancelled.'}</Notice>}
      <div style={sh.card}>
        {o.lines.map((l, i) => <div key={i} style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0', fontWeight: 600 }}><span>{l.quantity} × {l.name}</span></div>)}
        <div style={{ marginTop: 8, paddingTop: 10, borderTop: `1px solid ${LINE}`, fontWeight: 800, display: 'flex', justifyContent: 'space-between' }}><span>{paid}</span><span>{naira(o.total_kobo)}</span></div>
      </div>
      {err && <Notice kind="err">{err}</Notice>}
      {o.can_cancel && <button type="button" style={{ ...sh.ghost, color: BAD, marginBottom: 10, opacity: busy ? 0.6 : 1 }} disabled={busy} onClick={cancel}>{busy ? 'Cancelling…' : 'Cancel this order'}</button>}
      {table && tableCode() && !bad && <CallBar code={tableCode()} />}
      {onMore && <button type="button" style={sh.ghost} onClick={onMore}>Order something else</button>}
    </div>
  )
}

/** ROOMPIN-1: the six-digit room PIN. One field that shows the digits in two groups of three. */
export function PinBox({ id, value, onChange, err }) {
  const digits = String(value || '').replace(/\D/g, '').slice(0, 6)
  const shown = digits.length > 3 ? `${digits.slice(0, 3)} ${digits.slice(3)}` : digits
  return (
    <Field id={id} label="Room PIN (6 digits)" error={err}>
      <input id={id} style={{ ...sh.input, borderColor: err ? BAD : LINE, fontSize: 26, letterSpacing: '.28em', textAlign: 'center', fontWeight: 800 }} inputMode="numeric" autoComplete="one-time-code" maxLength={7} value={shown} onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="••• •••" />
    </Field>
  )
}

/** One dish in a sheet: big photo, quantity, a note for the kitchen. */
function DishSheet({ item, n, note, onClose, onSave }) {
  const [q, setQ] = useState(Math.max(1, n))
  const [t, setT] = useState(note || '')
  return (
    <div role="dialog" aria-modal="true" aria-label={item.name} style={{ position: 'fixed', inset: 0, zIndex: 20, background: 'rgba(20,33,61,.45)', display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }} onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} style={{ width: '100%', maxWidth: 460, background: T.BG, borderRadius: '28px 28px 0 0', padding: '10px 18px 22px', boxSizing: 'border-box', maxHeight: '92vh', overflowY: 'auto' }}>
        <div style={{ width: 44, height: 5, borderRadius: 3, background: '#D8D2C6', margin: '0 auto 14px' }} />
        {item.photo ? <img src={item.photo} alt="" style={{ width: '100%', height: 200, objectFit: 'cover', borderRadius: 22, display: 'block' }} /> : <div style={{ display: 'flex', justifyContent: 'center' }}><Photo item={item} size={120} radius={32} /></div>}
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'baseline', marginTop: 14 }}>
          <div style={{ fontSize: 22, fontWeight: 800, letterSpacing: '-.01em', lineHeight: 1.15 }}>{item.name}</div>
          <div style={{ fontSize: 20, fontWeight: 800 }}>{naira(item.price_kobo)}</div>
        </div>
        {item.category && <div style={{ fontSize: 13, color: MUTE, marginTop: 4 }}>{item.category}</div>}
        {item.description && <p style={{ color: MUTE, lineHeight: 1.45, margin: '8px 0 0' }}>{item.description}</p>}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', margin: '16px 0 10px' }}>
          <b>How many?</b>
          <Stepper n={q} name={item.name} min={1} onMinus={() => setQ((x) => Math.max(1, x - 1))} onPlus={() => setQ((x) => Math.min(10, x + 1))} />
        </div>
        <Field id="gm-dish-note" label="Note for the kitchen (optional)">
          <input id="gm-dish-note" style={{ ...sh.input, minHeight: 48, fontSize: 15 }} maxLength={120} value={t} onChange={(e) => setT(e.target.value)} placeholder="For example: less pepper" />
        </Field>
        <button type="button" style={{ ...sh.primary, justifyContent: 'space-between' }} onClick={() => onSave(q, t)}><span>{n > 0 ? 'Update order' : 'Add to order'}</span><span>{naira(item.price_kobo * q)}</span></button>
        {n > 0 && <button type="button" style={{ ...sh.link, width: '100%', color: BAD, marginTop: 6 }} onClick={() => onSave(0, '')}>Remove from order</button>}
      </div>
    </div>
  )
}

/**
 * mode: 'room' | 'table'. menu: { property, table?, items[], can_pay_online? }. onPlace(payload) resolves { token, pay_url? }.
 */
export default function GuestMenu({ mode, menu, onPlace, onHome, code }) {
  const items = useMemo(() => menu.items || [], [menu])
  const cats = useMemo(() => [...new Set(items.map((i) => i.category || 'Menu'))], [items])
  const [view, setView] = useState('menu')
  const [cat, setCat] = useState('')                       // '' = all
  const [sheet, setSheet] = useState(null)                 // the dish whose sheet is open
  const [qty, setQty] = useState({})
  const [notes, setNotes] = useState({})
  const [name, setName] = useState('')
  const entered = mode === 'room' && !!menu.stay                                         // ROOM-GATE-1: already verified at the gate, no surname box
  const [pin, setPin] = useState('')                    // ROOMPIN-1: the room PIN, asked only when the order is billed to a room
  const [way, setWay] = useState('pin')                  // table page, "Charge to my room": 'pin' (I have the PIN) or 'ask' (ask the room guest)
  const [room, setRoom] = useState('')
  const [pay, setPay] = useState(mode === 'room' ? 'room' : 'table')
  const [website, setWebsite] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const picked = useMemo(() => items.filter((i) => qty[i.id] > 0), [items, qty])
  const count = picked.reduce((s, i) => s + qty[i.id], 0)
  const total = picked.reduce((s, i) => s + i.price_kobo * qty[i.id], 0)
  const bump = (id, n) => setQty((q) => ({ ...q, [id]: Math.max(0, Math.min(10, (q[id] || 0) + n)) }))
  const needsRoom = mode === 'table' && pay === 'room'
  const needsPin = (mode === 'room' && !entered && pay === 'room') || (needsRoom && way === 'pin')
  const needsAsk = needsRoom && way === 'ask'
  const ready = !busy && count > 0 && (!needsPin || pin.replace(/\D/g, '').length === 6) && (!needsRoom || room.trim().length > 0) && (!needsAsk || name.trim().length >= 2)
  const shown = cats.filter((c) => !cat || c === cat)
  // GUEST-UI-1: phone back / swipe-back closes the dish sheet, then leaves "Your order", before it leaves the menu.
  const step = (kind) => { try { window.history.pushState({ gm: kind }, '') } catch { /* old browser */ } }
  const back = () => { try { window.history.back() } catch { setView('menu'); setSheet(null) } }
  useEffect(() => {
    const onPop = (e) => { const g = e.state && e.state.gm; setView(g === 'order' ? 'order' : 'menu'); if (g !== 'sheet') setSheet(null) }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])
  const sub = mode === 'table' ? menu.table || menu.property : menu.property

  const send = async () => {
    setBusy(true); setErr('')
    try {
      const lines = picked.map((i) => ({ menu_item_id: i.id, quantity: qty[i.id], note: (notes[i.id] || '').trim() || null }))
      const body = mode === 'room'
        ? { pay, website, lines, ...(needsPin ? { pin: pin.replace(/\D/g, '') } : {}) }
        : { pay, name: name.trim() || null, room: needsRoom ? room.trim() : null, pin: needsPin ? pin.replace(/\D/g, '') : null, approval: needsAsk, website, lines }
      const r = await onPlace(body)
      if (r.pay_url) { window.location.href = r.pay_url; return }
      window.location.assign(`/room/order/${r.token}`)
    } catch (e) { setErr(stayError(e)); if (needsPin) setPin('') } finally { setBusy(false) }
  }

  if (items.length === 0) return <Screen><TopBar title="Food and drinks" onBack={onHome} /><div style={sh.card}>{mode === 'table' ? 'The menu is not available right now. Please ask a waiter.' : 'Room service is not available right now. Please call reception.'}</div></Screen>

  if (view === 'order') {
    return (
      <Screen bar={count > 0 ? <BottomBar label={busy ? 'Sending…' : mode === 'room' && pay === 'paystack' ? 'Pay now' : needsAsk ? 'Ask the room guest' : 'Send order to the team'} right={naira(total)} enabled={ready} onClick={send} note="The team confirms before the kitchen starts." /> : null}>
        <TopBar title="Your order" sub={mode === 'table' ? `${menu.table || 'Your table'} · we bring it to you` : 'Check everything before you send it'} onBack={back}
          right={count > 0 ? <button type="button" style={{ ...sh.link, color: BAD }} onClick={() => { setQty({}); setNotes({}); back() }}>Cancel order</button> : null} />
        {count === 0 && <div style={sh.card}>Your order is empty. <button type="button" style={sh.link} onClick={back}>Choose something</button></div>}
        {picked.map((i) => (
          <div key={i.id} style={sh.card}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <Photo item={i} size={56} />
              <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontWeight: 800 }}>{i.name}</div><div style={{ fontSize: 13, color: MUTE }}>{naira(i.price_kobo)} each</div></div>
              <div style={{ fontWeight: 800 }}>{naira(i.price_kobo * qty[i.id])}</div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 12 }}>
              <Stepper n={qty[i.id]} name={i.name} onMinus={() => bump(i.id, -1)} onPlus={() => bump(i.id, 1)} />
              <button type="button" style={{ ...sh.link, color: BAD }} onClick={() => setQty((q) => ({ ...q, [i.id]: 0 }))}>Remove</button>
            </div>
            <input aria-label={`Note for ${i.name}`} style={{ ...sh.input, minHeight: 44, background: T.BG, fontSize: 14.5, marginTop: 10 }} maxLength={120} value={notes[i.id] || ''} onChange={(e) => setNotes((n) => ({ ...n, [i.id]: e.target.value }))} placeholder="Note, for example: less pepper" />
          </div>
        ))}
        {count > 0 && (
          <>
            {mode === 'table' && (
              <>
                <Field id="gm-name" label="Your name (so we know who to call)"><input id="gm-name" style={sh.input} maxLength={40} autoComplete="given-name" value={name} onChange={(e) => setName(e.target.value)} /></Field>
                <Label>How would you like to pay?</Label>
                <div role="radiogroup" aria-label="How would you like to pay?">
                  <Choice on={pay === 'table'} icon="cash" title="Pay at the table" onClick={() => setPay('table')} />
                  <Choice on={pay === 'counter'} icon="bill" title="Pay at the counter" onClick={() => setPay('counter')} />
                  <Choice on={pay === 'room'} icon="bag" title="Charge to my room" onClick={() => setPay('room')} />
                </div>
                {needsRoom && <div style={sh.card}>
                  <Field id="gm-room" label="Room number"><input id="gm-room" style={sh.input} maxLength={20} value={room} onChange={(e) => setRoom(e.target.value)} inputMode="numeric" /></Field>
                  <div role="radiogroup" aria-label="How do we check it is the room guest?">
                    <Choice on={way === 'pin'} icon="lock" title="I have the room PIN" onClick={() => setWay('pin')} />
                    <Choice on={way === 'ask'} icon="phone" title="Ask the room guest to approve" sub="We email them. They have 10 minutes." onClick={() => setWay('ask')} />
                  </div>
                  {way === 'pin' && <PinBox id="gm-pin" value={pin} onChange={setPin} err={!!err} />}
                  {way === 'ask' && <Field id="gm-who" label="Your first name (the room guest will see it)"><input id="gm-who" style={sh.input} maxLength={40} autoComplete="given-name" value={name} onChange={(e) => setName(e.target.value)} /></Field>}
                </div>}
              </>
            )}
            {mode === 'room' && (
              <>
                <Label>How would you like to pay?</Label>
                <div role="radiogroup" aria-label="How would you like to pay?">
                  <Choice on={pay === 'room'} icon="bill" title="Add it to my room bill" sub={entered ? 'You pay at check-out' : 'Staying here? Enter your room PIN. You pay at check-out.'} onClick={() => setPay('room')} />
                  {menu.can_pay_online && <Choice on={pay === 'paystack'} icon="card" title="Pay now with card or transfer" sub="On Paystack, the team starts once it is paid" onClick={() => setPay('paystack')} />}
                </div>
                {needsPin && <div style={sh.card}><PinBox id="gm-pin" value={pin} onChange={setPin} err={!!err} /></div>}
              </>
            )}
            <input tabIndex={-1} autoComplete="off" aria-hidden="true" style={{ position: 'absolute', left: '-9999px', height: 0, width: 0, opacity: 0 }} value={website} onChange={(e) => setWebsite(e.target.value)} name="website" />
            {err && <Notice kind="err">{err}</Notice>}
            <Foot>You can still cancel until the team confirms. Service charge or tax may be added.</Foot>
          </>
        )}
      </Screen>
    )
  }

  return (
    <Screen bar={<BottomBar label={`View order · ${count} ${count === 1 ? 'item' : 'items'}`} right={naira(total)} enabled={count > 0} onClick={() => { setView('order'); step('order') }} />}>
      <TopBar title={mode === 'table' ? 'Order from here' : 'Food and drinks'} sub={sub} onBack={onHome} />
      {mode === 'table' && code && <CallBar code={code} />}
      {cats.length > 1 && (
        <div style={{ display: 'flex', gap: 8, overflowX: 'auto', padding: '4px 0 10px', margin: '0 -18px', paddingLeft: 18, paddingRight: 18 }}>
          <Chip on={!cat} onClick={() => setCat('')}>All</Chip>
          {cats.map((c) => <Chip key={c} on={cat === c} onClick={() => setCat(c)}>{c}</Chip>)}
        </div>
      )}
      {shown.map((c) => (
        <div key={c}>
          {(cats.length > 1 || cat) && <Label>{c}</Label>}
          <div style={{ ...sh.card, padding: '4px 14px' }}>
            {items.filter((i) => (i.category || 'Menu') === c).map((i, idx) => (
              <div key={i.id} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 0', borderTop: idx ? `1px solid ${LINE}` : 0 }}>
                <button type="button" onClick={() => { setSheet(i); step('sheet') }} aria-label={`${i.name}, ${naira(i.price_kobo)}. See details`} style={{ display: 'flex', alignItems: 'center', gap: 12, flex: 1, minWidth: 0, textAlign: 'left', background: 'none', border: 0, padding: 0, cursor: 'pointer', fontFamily: 'inherit', color: INK }}>
                  <Photo item={i} size={64} />
                  <span style={{ minWidth: 0 }}><span style={{ display: 'block', fontWeight: 800, fontSize: 15.5, lineHeight: 1.2 }}>{i.name}</span><span style={{ display: 'block', fontSize: 14, color: MUTE, marginTop: 3 }}>{naira(i.price_kobo)}</span></span>
                </button>
                {qty[i.id] > 0
                  ? <Stepper n={qty[i.id]} name={i.name} onMinus={() => bump(i.id, -1)} onPlus={() => bump(i.id, 1)} />
                  : <button type="button" aria-label={`Add ${i.name}`} onClick={() => bump(i.id, 1)} style={{ width: 44, height: 44, borderRadius: 14, border: 0, background: ACC, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', padding: 0 }}><Icon n="plus" size={20} color="#fff" w={2.2} /></button>}
              </div>
            ))}
          </div>
        </div>
      ))}
      <Foot>{mode === 'table' ? 'We bring your order to your table.' : 'The team confirms every order before the kitchen starts.'}</Foot>
      {sheet && <DishSheet item={sheet} n={qty[sheet.id] || 0} note={notes[sheet.id]} onClose={back} onSave={(q, t) => { setQty((x) => ({ ...x, [sheet.id]: q })); setNotes((x) => ({ ...x, [sheet.id]: t })); back() }} />}
    </Screen>
  )
}

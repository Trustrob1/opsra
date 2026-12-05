/**
 * frontend/src/pages/RoomOrderPage.jsx
 * HOSP-3k - a guest scans the QR code in their room and orders room service. No login: the code names the room, the surname proves the guest.
 * Every order waits for the hotel team to confirm it. Pay by room bill, or pay now on Paystack. Money travels as kobo.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { ds } from '../utils/ds'
import { getRoomMenu, placeRoomOrder, getRoomOrder, stayError } from '../services/stay.service'

const naira = (k) => `₦${(Number(k || 0) / 100).toLocaleString('en-NG', { maximumFractionDigits: 2 })}`
const wrap = { minHeight: '100vh', background: ds.light, fontFamily: ds.fontDm, color: ds.dark }
const box = { maxWidth: 560, margin: '0 auto', padding: '16px 14px 120px' }
const card = { background: ds.white, border: `1px solid ${ds.border}`, borderRadius: 12, padding: 14, marginBottom: 12 }
const btn = { background: ds.teal, color: '#fff', border: 0, borderRadius: 10, padding: '0 18px', minHeight: 48, fontWeight: 700, fontSize: 16, cursor: 'pointer', width: '100%' }
const inp = { width: '100%', minHeight: 46, border: `1px solid ${ds.border}`, borderRadius: 10, padding: '0 12px', fontSize: 16, boxSizing: 'border-box', fontFamily: 'inherit' }
const step = { border: `1px solid ${ds.border}`, background: ds.white, borderRadius: 8, width: 44, height: 44, fontSize: 20, cursor: 'pointer' }

const STATUS = {
  awaiting_payment: ['Waiting for your payment', 'Finish paying on Paystack and this page updates by itself.'],
  waiting: ['Sent to the team', 'We are confirming your order. This page updates by itself.'],
  confirmed: ['Confirmed', 'Your order is with the kitchen. It will be brought to your room.'],
  declined: ['Sorry, we could not take this order', ''],
}

function Track({ orderToken }) {
  const [o, setO] = useState(null)
  const [err, setErr] = useState('')
  const load = useCallback(() => { getRoomOrder(orderToken).then(setO).catch((e) => setErr(stayError(e, 'We could not find this order.'))) }, [orderToken])
  useEffect(() => { load(); const t = setInterval(() => { if (document.visibilityState === 'visible') load() }, 6000); return () => clearInterval(t) }, [load])
  if (err) return <div style={card} role="alert">{err}</div>
  if (!o) return <div style={card}>Loading…</div>
  const [title, line] = STATUS[o.status] || ['Your order', '']
  return (
    <div style={card} aria-live="polite">
      <div style={{ fontWeight: 800, fontSize: 20 }}>{title}</div>
      <p style={{ color: ds.gray }}>{o.status === 'declined' ? `${o.reason || ''}${o.refund ? ' Your payment has been refunded.' : ''}` : line}</p>
      {o.lines.map((l, i) => <div key={i} style={{ display: 'flex', justifyContent: 'space-between' }}><span>{l.quantity} × {l.name}</span></div>)}
      <div style={{ marginTop: 10, fontWeight: 700 }}>Total {naira(o.total_kobo)} · {o.pay === 'room' ? 'charged to your room' : 'paid online'}</div>
    </div>
  )
}

export default function RoomOrderPage({ code, orderToken }) {
  const [menu, setMenu] = useState(null)
  const [fatal, setFatal] = useState('')
  const [qty, setQty] = useState({})
  const [surname, setSurname] = useState('')
  const [pay, setPay] = useState('room')
  const [note, setNote] = useState('')
  const [website, setWebsite] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [placed, setPlaced] = useState(orderToken || '')
  useEffect(() => { document.title = 'Order room service' }, [])
  useEffect(() => { if (code) getRoomMenu(code).then(setMenu).catch((e) => setFatal(stayError(e, 'This code is not working. Please ask reception for help.'))) }, [code])
  const items = useMemo(() => (menu?.items || []).filter((i) => qty[i.id] > 0), [menu, qty])
  const total = items.reduce((s, i) => s + i.price_kobo * qty[i.id], 0)
  const groups = useMemo(() => {
    const g = {}
    for (const i of menu?.items || []) (g[i.category || 'Menu'] ||= []).push(i)
    return Object.entries(g)
  }, [menu])
  const bump = (id, n) => setQty((q) => ({ ...q, [id]: Math.max(0, Math.min(10, (q[id] || 0) + n)) }))
  const send = async () => {
    setBusy(true); setErr('')
    try {
      const r = await placeRoomOrder(code, { surname: surname.trim(), pay, note: note.trim() || null, website, lines: items.map((i) => ({ menu_item_id: i.id, quantity: qty[i.id] })) })
      if (r.pay_url) { window.location.href = r.pay_url; return }
      setPlaced(r.token)
    } catch (e) { setErr(stayError(e)) } finally { setBusy(false) }
  }
  if (placed) {
    return (
      <div style={wrap}><div style={box}>
        <h1 style={{ fontSize: 22 }}>Your room service order</h1>
        <Track orderToken={placed} />
        {!orderToken && <button type="button" style={{ ...btn, background: ds.white, color: ds.dark, border: `1px solid ${ds.border}` }} onClick={() => { setPlaced(''); setQty({}) }}>Order something else</button>}
      </div></div>
    )
  }
  if (fatal) return <div style={wrap}><div style={box}><div style={card} role="alert">{fatal}</div></div></div>
  if (!menu) return <div style={wrap}><div style={box}>Loading…</div></div>
  return (
    <div style={wrap}><div style={box}>
      <h1 style={{ fontSize: 22, marginBottom: 4 }}>Room service</h1>
      <p style={{ color: ds.gray, marginTop: 0 }}>{menu.property}. Choose what you would like. The team confirms every order before the kitchen starts.</p>
      {menu.items.length === 0 && <div style={card}>Room service is not available right now. Please call reception.</div>}
      {groups.map(([cat, list]) => (
        <div key={cat} style={card}>
          <div style={{ fontWeight: 800, marginBottom: 8 }}>{cat}</div>
          {list.map((i) => (
            <div key={i.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '8px 0', borderTop: `1px solid ${ds.border}` }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                {i.photo && <img src={i.photo} alt="" loading="lazy" style={{ width: 56, height: 56, objectFit: 'cover', borderRadius: 10, flex: '0 0 56px' }} />}
                <div><div style={{ fontWeight: 600 }}>{i.name}</div><div style={{ color: ds.gray, fontSize: 14 }}>{naira(i.price_kobo)}</div></div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <button type="button" style={step} aria-label={`Remove one ${i.name}`} onClick={() => bump(i.id, -1)}>−</button>
                <span style={{ minWidth: 20, textAlign: 'center' }}>{qty[i.id] || 0}</span>
                <button type="button" style={step} aria-label={`Add one ${i.name}`} onClick={() => bump(i.id, 1)}>+</button>
              </div>
            </div>
          ))}
        </div>
      ))}
      {items.length > 0 && (
        <div style={card}>
          <label htmlFor="ro-note" style={{ fontWeight: 700 }}>Anything we should know?</label>
          <input id="ro-note" style={inp} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} placeholder="For example: no pepper" />
          <label htmlFor="ro-name" style={{ fontWeight: 700, display: 'block', marginTop: 12 }}>Your surname (as on your booking)</label>
          <input id="ro-name" style={inp} autoComplete="family-name" value={surname} onChange={(e) => setSurname(e.target.value)} />
          <div style={{ fontWeight: 700, marginTop: 12 }}>How would you like to pay?</div>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', minHeight: 44 }}><input type="radio" name="pay" checked={pay === 'room'} onChange={() => setPay('room')} /> Add it to my room bill</label>
          {menu.can_pay_online && <label style={{ display: 'flex', gap: 8, alignItems: 'center', minHeight: 44 }}><input type="radio" name="pay" checked={pay === 'paystack'} onChange={() => setPay('paystack')} /> Pay now with card or transfer</label>}
          <input tabIndex={-1} autoComplete="off" aria-hidden="true" style={{ position: 'absolute', left: '-9999px', height: 0, width: 0, opacity: 0 }} value={website} onChange={(e) => setWebsite(e.target.value)} name="website" />
          {err && <div role="alert" style={{ color: ds.red, marginTop: 10 }}>{err}</div>}
        </div>
      )}
      {items.length > 0 && (
        <div style={{ position: 'fixed', left: 0, right: 0, bottom: 0, background: ds.white, borderTop: `1px solid ${ds.border}`, padding: 12 }}>
          <div style={{ maxWidth: 560, margin: '0 auto' }}>
            <button type="button" style={{ ...btn, opacity: busy || surname.trim().length < 2 ? 0.6 : 1 }} disabled={busy || surname.trim().length < 2} onClick={send}>
              {busy ? 'Sending…' : pay === 'paystack' ? `Pay ${naira(total)}` : `Send order · ${naira(total)}`}
            </button>
            <div style={{ color: ds.gray, fontSize: 12, textAlign: 'center', marginTop: 4 }}>Service charge or tax may be added when the team confirms.</div>
          </div>
        </div>
      )}
    </div></div>
  )
}

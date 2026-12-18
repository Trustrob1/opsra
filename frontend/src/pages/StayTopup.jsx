/**
 * frontend/src/pages/StayTopup.jsx
 * ONLINE-TOPUP-1 - "Spending balance / Add money" on the guest's own booking page (/stay/manage/:token, also each room of a group).
 * Pick or type an amount, pay by card or bank transfer. A transfer has no deadline: the hotel confirms it and the money appears on the stay.
 * Nothing here shows a room number. Money is kobo.
 */
import { useState } from 'react'
import { ds } from '../utils/ds'
import { addStayMoney, claimStayTopupPaid, cancelStayTopup, getStayBooking, stayError } from '../services/stay.service'
import { nairaToKobo, amountProblem, waitingTopups, naira } from './stayTopupLogic'

const C = { dark: ds.dark, teal: ds.teal, tealDark: ds.tealDark, mint: ds.mint, border: ds.border, gray: ds.gray, red: '#B42318', redBg: '#FFF5F5', amber: '#8A5A00', amberBg: '#FFF6E0', green: '#0B6B3A', greenBg: '#E7F6EC', off: '#A9B8D6' }
const font = ds.fontDm
const smallCap = { fontSize: 12, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: C.gray }
const card = { background: '#fff', border: `1px solid ${C.border}`, borderRadius: ds.radius.xl, padding: 18, marginBottom: 14, boxShadow: ds.cardShadow }
const solid = (off) => ({ minHeight: 46, padding: '0 20px', borderRadius: ds.radius.md, border: 'none', background: off ? C.off : C.teal, color: '#fff', fontWeight: 700, fontSize: 15, cursor: off ? 'not-allowed' : 'pointer', fontFamily: font })
const ghost = { minHeight: 44, padding: '0 16px', borderRadius: ds.radius.md, border: `1.5px solid ${C.border}`, background: '#fff', color: C.tealDark, fontWeight: 600, fontSize: 14, cursor: 'pointer', fontFamily: font }
const field = { height: 48, border: `1.5px solid ${C.border}`, borderRadius: ds.radius.md, padding: '0 12px', fontSize: 16, fontFamily: font, color: C.dark, background: '#fff', width: '100%', boxSizing: 'border-box' }
const note = (kind) => ({ borderRadius: 10, padding: '10px 14px', marginTop: 10, fontSize: 14, background: kind === 'err' ? C.redBg : kind === 'ok' ? C.greenBg : C.amberBg, color: kind === 'err' ? C.red : kind === 'ok' ? C.green : C.amber })

function Waiting({ token, item, onBooking, setErr, api }) {
  const [busy, setBusy] = useState(false)
  const [shot, setShot] = useState(null)
  const bank = item.method === 'bank_transfer' ? item : null
  const run = async (fn) => {
    setBusy(true); setErr(null)
    try { onBooking(await fn()) } catch (x) { setErr(stayError(x)) } finally { setBusy(false) }
  }
  return (
    <div style={{ marginTop: 12, borderTop: `1px solid ${C.border}`, paddingTop: 12 }}>
      <div style={{ fontWeight: 700 }}>{naira(item.amount_kobo)} {bank ? (bank.claimed ? 'is being checked' : 'to send') : 'waiting for your card payment'}</div>
      {bank && bank.bank && !bank.claimed && (
        <div style={{ marginTop: 8, display: 'grid', gap: 6, fontSize: 15 }}>
          <div style={smallCap}>Send exactly {naira(item.amount_kobo)} to</div>
          {[['Bank', bank.bank.bank_name], ['Account name', bank.bank.account_name], ['Account number', bank.bank.account_number], ['Put this in the description', item.reference]].map(([k, v]) => (
            <div key={k} style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}><span style={{ color: C.gray }}>{k}</span><b>{v}</b></div>))}
          <div style={{ color: C.gray, fontSize: 13 }}>There is no deadline on this. When the hotel sees the money, it appears in your spending balance and we message you.</div>
          <label style={{ ...smallCap, marginTop: 6 }} htmlFor={`shot-${item.reference}`}>Photo of your receipt (optional)</label>
          <input id={`shot-${item.reference}`} type="file" accept="image/*" onChange={(e) => setShot(e.target.files?.[0] || null)} style={{ fontSize: 14 }} />
        </div>)}
      {bank?.claimed && <div style={note('ok')}>Thank you. The hotel is checking your transfer and we will email you once it is on your stay.</div>}
      <div style={{ marginTop: 10, display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        {bank && !bank.claimed && <button type="button" disabled={busy} style={solid(busy)} onClick={() => run(() => (api ? api.claim(item.reference, shot) : claimStayTopupPaid(token, item.reference, shot).then(() => getStayBooking(token))))}>{busy ? 'One moment…' : 'I have paid'}</button>}
        {!bank && item.pay_url && <a href={item.pay_url} style={{ ...solid(false), display: 'inline-flex', alignItems: 'center', textDecoration: 'none' }}>Pay {naira(item.amount_kobo)} by card</a>}
        {!bank?.claimed && <button type="button" disabled={busy} style={ghost} onClick={() => run(() => (api ? api.cancel(item.reference) : cancelStayTopup(token, item.reference)))}>Cancel this top-up</button>}
      </div>
    </div>
  )
}

/** `api` (optional) lets the room page use the same card with its own session: { add(body), claim(reference, file), cancel(reference) }. */
export default function StayTopup({ token, topup, onBooking, api }) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [method, setMethod] = useState('paystack')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(null)
  if (!topup || !topup.enabled || !topup.can) return null
  const kobo = nairaToKobo(text)
  const problem = text ? amountProblem(kobo, topup) : ''
  const waiting = waitingTopups(topup.items)
  const go = async () => {
    const bad = amountProblem(kobo, topup)
    if (bad) { setErr(bad); return }
    setBusy(true); setErr(null)
    try {
      const out = await (api ? api.add({ amount_kobo: kobo, method }) : addStayMoney(token, { amount_kobo: kobo, method }))
      if (out.pay_url) { window.location.href = out.pay_url; return }
      onBooking(api ? out : await getStayBooking(token)); setOpen(false); setText('')
    } catch (x) { setErr(stayError(x)) } finally { setBusy(false) }
  }
  return (
    <div style={card}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <div style={smallCap}>Spending balance</div>
          <div style={{ fontSize: 24, fontWeight: 800, color: C.dark }}>{naira(topup.credit_kobo)}</div>
          <div style={{ fontSize: 13, color: C.gray }}>Money on your stay for room services. Unused money is returned or taken off your bill at check-out.</div>
        </div>
        {!open && <button type="button" style={solid(false)} onClick={() => setOpen(true)}>Add money</button>}
      </div>
      {err && <div role="alert" style={note('err')}>{err}</div>}
      {open && (
        <div style={{ marginTop: 14, borderTop: `1px solid ${C.border}`, paddingTop: 14 }}>
          <div style={smallCap}>How much do you want to add?</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '8px 0' }}>
            {topup.quick.map((q) => <button key={q} type="button" style={{ ...ghost, background: kobo === q ? C.mint : '#fff' }} onClick={() => setText(String(q / 100))}>{naira(q)}</button>)}
          </div>
          <label style={{ ...smallCap, display: 'block', marginBottom: 6 }} htmlFor="tu-amt">Or type an amount (smallest {naira(topup.min_kobo)})</label>
          <input id="tu-amt" inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} placeholder="50,000" style={field} />
          {problem && <div style={{ color: C.red, fontSize: 13, marginTop: 6 }}>{problem}</div>}
          <div style={{ ...smallCap, marginTop: 14 }}>Pay with</div>
          <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
            {[['paystack', 'Card'], ['bank_transfer', 'Bank transfer']].map(([k, label]) => (
              <button key={k} type="button" aria-pressed={method === k} style={{ ...ghost, background: method === k ? C.mint : '#fff', borderColor: method === k ? C.teal : C.border }} onClick={() => setMethod(k)}>{label}</button>))}
          </div>
          <div style={{ marginTop: 14, display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button type="button" disabled={busy || !!problem || kobo == null} style={solid(busy || !!problem || kobo == null)} onClick={go}>{busy ? 'One moment…' : kobo != null && !problem ? `Continue with ${naira(kobo)}` : 'Continue'}</button>
            <button type="button" style={ghost} onClick={() => { setOpen(false); setErr(null) }}>Not now</button>
          </div>
        </div>)}
      {waiting.map((w) => <Waiting key={w.reference} token={token} item={w} onBooking={onBooking} setErr={setErr} api={api} />)}
    </div>
  )
}

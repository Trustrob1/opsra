/**
 * frontend/src/pages/RoomTopup.jsx
 * GUEST-UI-1 - "Add spending money" as its own screen on the room page: pick or type an amount, pay by card or bank transfer. A transfer has
 * no deadline: the hotel confirms it and the money appears on the stay. Same data calls as StayTopup (api = add / claim / cancel); money is kobo.
 */
import { useState } from 'react'
import { T, sh, Tile, Screen, TopBar, BottomBar, Chip, Choice, Field, Notice, Label } from './guestKit'
import { stayError } from '../services/stay.service'
import { nairaToKobo, amountProblem, waitingTopups, naira } from './stayTopupLogic'

const { INK, MUTE, LINE } = T

function Waiting({ item, api, onBooking, setErr }) {
  const [busy, setBusy] = useState(false)
  const [shot, setShot] = useState(null)
  const bank = item.method === 'bank_transfer' ? item : null
  const run = async (fn) => {
    setBusy(true); setErr(null)
    try { onBooking(await fn()) } catch (x) { setErr(stayError(x)) } finally { setBusy(false) }
  }
  return (
    <div style={sh.card}>
      <div style={{ fontWeight: 800, fontSize: 16 }}>{naira(item.amount_kobo)} {bank ? (bank.claimed ? 'is being checked' : 'to send') : 'waiting for your card payment'}</div>
      {bank && bank.bank && !bank.claimed && (
        <div style={{ marginTop: 10, display: 'grid', gap: 8, fontSize: 15 }}>
          <div style={{ fontSize: 12.5, color: MUTE, fontWeight: 700 }}>Send exactly {naira(item.amount_kobo)} to</div>
          {[['Bank', bank.bank.bank_name], ['Account name', bank.bank.account_name], ['Account number', bank.bank.account_number], ['Put this in the description', item.reference]].map(([k, v]) => (
            <div key={k} style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}><span style={{ color: MUTE }}>{k}</span><b style={{ textAlign: 'right', wordBreak: 'break-word' }}>{v}</b></div>))}
          <div style={{ color: MUTE, fontSize: 13 }}>There is no deadline on this. When the hotel sees the money, it appears in your spending money and we message you.</div>
          <label htmlFor={`shot-${item.reference}`} style={{ fontSize: 13, fontWeight: 700 }}>Photo of your receipt (optional)</label>
          <input id={`shot-${item.reference}`} type="file" accept="image/*" onChange={(e) => setShot(e.target.files?.[0] || null)} style={{ fontSize: 14 }} />
        </div>)}
      {bank?.claimed && <div style={{ marginTop: 10 }}><Notice kind="ok">Thank you. The hotel is checking your transfer and we will email you once it is on your stay.</Notice></div>}
      <div style={{ marginTop: 12, display: 'grid', gap: 10 }}>
        {bank && !bank.claimed && <button type="button" disabled={busy} style={{ ...sh.primary, opacity: busy ? 0.5 : 1 }} onClick={() => run(() => api.claim(item.reference, shot))}>{busy ? 'One moment…' : 'I have paid'}</button>}
        {!bank && item.pay_url && <a href={item.pay_url} style={sh.primary}>Pay {naira(item.amount_kobo)} by card</a>}
        {!bank?.claimed && <button type="button" disabled={busy} style={sh.ghost} onClick={() => run(() => api.cancel(item.reference))}>Cancel this top-up</button>}
      </div>
    </div>
  )
}

export default function RoomTopup({ topup, api, onBooking, onBack }) {
  const [text, setText] = useState('')
  const [method, setMethod] = useState('paystack')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(null)
  if (!topup || !topup.enabled || !topup.can) return <Screen><TopBar title="Add spending money" onBack={onBack} /><div style={sh.card}>Adding money is not available right now. Please ask reception.</div></Screen>
  const kobo = nairaToKobo(text)
  const problem = text ? amountProblem(kobo, topup) : ''
  const waiting = waitingTopups(topup.items)
  const ok = !busy && !problem && kobo != null
  const go = async () => {
    const bad = amountProblem(kobo, topup)
    if (bad) { setErr(bad); return }
    setBusy(true); setErr(null)
    try {
      const out = await api.add({ amount_kobo: kobo, method })
      if (out.pay_url) { window.location.href = out.pay_url; return }
      onBooking(out); setText('')
    } catch (x) { setErr(stayError(x)) } finally { setBusy(false) }
  }
  return (
    <Screen bar={<BottomBar label={busy ? 'One moment…' : ok ? `Continue with ${naira(kobo)}` : 'Continue'} enabled={ok} onClick={go} />}>
      <TopBar title="Add spending money" sub="Pay for food and services from your phone" onBack={onBack} />
      <div style={{ ...sh.card, display: 'flex', alignItems: 'center', gap: 14 }}>
        <Tile n="wallet" bg="#D6F0DE" color={T.GOOD} size={50} />
        <div><div style={{ fontSize: 13, color: MUTE, fontWeight: 700 }}>Spending money now</div><div style={{ fontSize: 26, fontWeight: 800, letterSpacing: '-.02em' }}>{naira(topup.credit_kobo)}</div></div>
      </div>
      <div style={{ fontSize: 13, color: MUTE, margin: '-2px 4px 6px' }}>Unused money is returned or taken off your bill at check-out.</div>
      {err && <Notice kind="err">{err}</Notice>}
      <Label>How much do you want to add?</Label>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
        {topup.quick.map((q) => <Chip key={q} on={kobo === q} onClick={() => setText(String(q / 100))}>{naira(q)}</Chip>)}
      </div>
      <Field id="tu-amt" label={`Or type an amount (smallest ${naira(topup.min_kobo)})`} error={!!problem} hint={problem || undefined}>
        <input id="tu-amt" inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} placeholder="50,000" style={{ ...sh.input, borderColor: problem ? T.BAD : LINE, color: INK }} />
      </Field>
      <Label>Pay with</Label>
      <div role="radiogroup" aria-label="Pay with">
        <Choice on={method === 'paystack'} icon="card" title="Card" sub="Pay securely on Paystack" onClick={() => setMethod('paystack')} />
        <Choice on={method === 'bank_transfer'} icon="bank" title="Bank transfer" sub="The hotel confirms it, no deadline" onClick={() => setMethod('bank_transfer')} />
      </div>
      {waiting.length > 0 && <Label>Waiting for you</Label>}
      {waiting.map((w) => <Waiting key={w.reference} item={w} api={api} onBooking={onBooking} setErr={setErr} />)}
    </Screen>
  )
}

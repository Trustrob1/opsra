/**
 * frontend/src/modules/hospitality/RequestCard.jsx
 * ROOM-REQ-1 - one guest request for staff: what was asked, how the guest will pay, and the buttons.
 * "Done" asks how it was paid: added to the room bill, or cash / POS / bank transfer taken now (the server records the charge and the payment, so the
 * guest's statement shows both and nothing more is owed). A request paid by card up front just closes. A request for an outside driver is sent to the
 * driver as a link and the hotel records no money. Money is kobo.
 */
import { useEffect, useState } from 'react'
import { autoPrint } from '../invoices/printSlip'   // PRINT-AUTO-1
import AutoPrintSwitch from '../invoices/AutoPrintSwitch'
import { ds } from '../../utils/ds'
import { lab, inp, btnP, btnG, btnDanger, disabled, naira } from '../inventory/stockUi'
import { confirmGuestRequest, declineGuestRequest, doneGuestRequest, getPaymentAccounts, sendProviderLink, hospError, toKobo, toNaira } from '../../services/hospitality.service'
import { HOW, JOB_NAME, doneBox, toneStyle, ago } from './requestsLogic'

const tap = { minHeight: 44 }
const money = (k) => naira(toNaira(k))
const TRIP = { sent: 'Sent to the driver', accepted: 'Driver accepted', on_way: 'Driver on the way', picked_up: 'Guest picked up', done: 'Trip finished', declined: 'Driver cannot do it' }

export function PayChip({ r }) {
  return <span style={{ ...toneStyle(r.pay_tone), borderRadius: 999, padding: '3px 10px', fontSize: 12.5, fontWeight: 700, whiteSpace: 'nowrap' }}>{r.pay_label}</span>
}

function DriverBox({ r, setErr }) {
  const [link, setLink] = useState(null)
  const [busy, setBusy] = useState(false)
  const send = async () => { setBusy(true); setErr(''); try { setLink(await sendProviderLink(r.id)) } catch (e) { setErr(hospError(e)) } finally { setBusy(false) } }
  const phone = String(link?.phone || '').replace(/[^\d]/g, '')
  return (
    <div style={{ marginTop: 8 }}>
      {r.provider?.name && <div style={{ fontSize: 14 }}>Driver: <strong>{r.provider.name}</strong>{r.provider.phone ? ` · ${r.provider.phone}` : ''}{r.provider.status ? ` · ${TRIP[r.provider.status] || r.provider.status}` : ''}</div>}
      {r.provider?.fare_kobo != null && r.provider.fare_kobo > 0 && <div style={{ fontSize: 13, color: ds.gray }}>Fare the driver noted: {money(r.provider.fare_kobo)} (paid to the driver, not to the hotel)</div>}
      {r.status !== 'done' && !link && <button type="button" style={disabled({ ...btnG, ...tap, marginTop: 6 }, busy)} disabled={busy} onClick={send}>{r.provider?.status ? 'Send the link again' : 'Send to driver'}</button>}
      {link && (
        <div style={{ marginTop: 6, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {phone && <a style={{ ...btnP, ...tap, textDecoration: 'none', display: 'inline-flex', alignItems: 'center' }} href={`https://wa.me/${phone.replace(/^0/, '234')}?text=${encodeURIComponent(link.text)}`} target="_blank" rel="noreferrer">Send by WhatsApp</a>}
          {phone && <a style={{ ...btnG, ...tap, textDecoration: 'none', display: 'inline-flex', alignItems: 'center' }} href={`sms:${phone}?body=${encodeURIComponent(link.text)}`}>Send by SMS</a>}
          <button type="button" style={{ ...btnG, ...tap }} onClick={() => navigator.clipboard?.writeText(link.text)}>Copy message</button>
        </div>)}
    </div>
  )
}

function DoneBox({ r, busy, onDone, onBack }) {
  const box = doneBox(r)
  const [how, setHow] = useState(box.pick)
  const [price, setPrice] = useState('')
  const [got, setGot] = useState('')
  const total = box.needsPrice ? toKobo(price || 0) : r.total_kobo
  const left = box.needsPrice ? total : box.left
  const taking = how !== 'room_bill' && left > 0
  const receive = got === '' ? left : toKobo(got)
  const [accts, setAccts] = useState([])   // PAY-DONE-1: which POS terminal or bank account took the money
  const [account, setAccount] = useState('')
  useEffect(() => { getPaymentAccounts(r.property_id, true).then(setAccts).catch(() => setAccts([])) }, [r.property_id])
  const acctKind = how === 'pos' ? 'pos' : how === 'bank_transfer' ? 'bank' : null
  const acctName = acctKind === 'pos' ? 'POS terminal' : 'Bank account'
  const opts = taking && acctKind ? accts.filter((a) => a.kind === acctKind) : []
  const acctId = opts.length === 1 ? opts[0].id : (opts.some((a) => a.id === account) ? account : '')
  const bad = box.needsPrice && !(total > 0) ? 'Enter the price.' : taking && (receive <= 0 || receive > left) ? `Enter an amount up to ${money(left)}.` : opts.length && !acctId ? `Choose the ${acctKind === 'pos' ? 'POS terminal' : 'bank account'}.` : ''
  if (box.blocked) return <div style={{ marginTop: 8, color: '#8A5A00', fontSize: 14 }} role="status">{r.pay_label}. You can close this once the money is in.<div><button type="button" style={{ ...btnG, ...tap, marginTop: 6 }} onClick={onBack}>Back</button></div></div>
  return (
    <div style={{ marginTop: 8, borderTop: `1px solid ${ds.border}`, paddingTop: 10, display: 'grid', gap: 8 }}>
      {box.needsPrice && <div><label style={lab} htmlFor={`dp-${r.id}`}>Price (₦)</label><input id={`dp-${r.id}`} inputMode="decimal" style={{ ...inp, ...tap, width: 140 }} value={price} onChange={(e) => setPrice(e.target.value.replace(/[^\d.]/g, ''))} /></div>}
      {box.paidOnline > 0 && <div style={{ fontSize: 14 }}>Already paid online: <strong>{money(box.paidOnline)}</strong></div>}
      {left > 0 || box.needsPrice ? (
        <>
          <div style={lab}>How was the {box.paidOnline > 0 ? 'rest ' : ''}{money(left)} paid?</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {box.methods.map((m) => <button key={m} type="button" aria-pressed={how === m} style={{ ...btnG, ...tap, ...(how === m ? { background: ds.mint, borderColor: ds.teal } : {}) }} onClick={() => setHow(m)}>{HOW[m]}</button>)}
          </div>
          {opts.length === 1 && <div style={{ fontSize: 14 }}>{acctName}: <strong>{opts[0].label}</strong></div>}
          {opts.length > 1 && <div><label style={lab} htmlFor={`da-${r.id}`}>{acctName}</label>
            <select id={`da-${r.id}`} style={{ ...inp, ...tap }} value={acctId} onChange={(e) => setAccount(e.target.value)}><option value="">Choose</option>{opts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}</select></div>}
          {taking && <div><label style={lab} htmlFor={`dg-${r.id}`}>Amount received (₦)</label><input id={`dg-${r.id}`} inputMode="decimal" style={{ ...inp, ...tap, width: 140 }} value={got === '' ? String(left / 100) : got} onChange={(e) => setGot(e.target.value.replace(/[^\d.]/g, ''))} />
            {receive < left && receive > 0 && <div style={{ fontSize: 13, color: ds.gray }}>{money(left - receive)} stays owing on the room bill.</div>}</div>}
          {how === 'room_bill' && <div style={{ fontSize: 13, color: ds.gray }}>{money(left)} is added to the guest's room bill.</div>}
        </>) : <div style={{ fontSize: 14 }}>Fully paid online. Closing this adds the service to the statement and nothing is owed.</div>}
      {bad && <div role="alert" style={{ color: '#9B2C2C', fontSize: 14 }}>{bad}</div>}
      {taking && <AutoPrintSwitch />}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button type="button" style={disabled({ ...btnP, ...tap }, busy || !!bad)} disabled={busy || !!bad} onClick={() => onDone(box.needsPrice ? total : null, taking || (how === 'room_bill' && left > 0) ? how : null, taking ? receive : null, acctId || null)}>Mark done</button>
        <button type="button" style={{ ...btnG, ...tap }} onClick={onBack}>Back</button>
      </div>
    </div>
  )
}

/** `compact` hides the long detail (used for finished requests in a column). `canAct` is false for people who may only look. */
export default function RequestCard({ r, setErr, onChanged, canAct = true, compact = false, onOpen }) {
  const [busy, setBusy] = useState(false)
  const [mode, setMode] = useState('')              // '' | done | decline
  const [reason, setReason] = useState('')
  const open = r.status === 'waiting' || r.status === 'confirmed'
  const money_ = r.kind === 'service' && r.pay_to !== 'provider' && r.total_kobo + (r.on_request ? 1 : 0) > 0
  const run = async (fn) => { setBusy(true); setErr(''); try { await fn(); setMode(''); setReason(''); if (onChanged) onChanged() } catch (e) { setErr(hospError(e)) } finally { setBusy(false) } }
  return (
    <div style={{ border: `1px solid ${ds.border}`, borderRadius: 10, padding: 12, background: '#fff', ...(onOpen ? { cursor: 'pointer' } : {}) }}
      onClick={onOpen ? (e) => { if (!e.target.closest('button,a,input,select,label,textarea')) onOpen(r.id) } : undefined}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <strong>Room {r.room} · {r.title}</strong><span style={{ color: ds.gray, fontSize: 13 }}>{ago(r.created_at)}</span>
      </div>
      <div style={{ color: ds.gray, fontSize: 14 }}>{r.guest_name}{r.option ? ` · ${r.option}` : ''}{r.plate ? ` · car ${r.plate}` : ''}{r.pickup ? ` · ${r.pickup}` : ''}</div>
      {!compact && r.lines?.length > 0 && <ul style={{ margin: '6px 0', paddingLeft: 18 }}>{r.lines.map((l, i) => <li key={i}>{l.quantity} × {l.name}</li>)}</ul>}
      {!compact && r.note && <div style={{ color: ds.gray, fontSize: 14 }}>Note: {r.note}</div>}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', margin: '6px 0 2px' }}>
        <PayChip r={r} />
        {!compact && r.handled_job && r.handled_job !== 'front_desk' && <span style={{ color: ds.gray, fontSize: 12.5 }}>{JOB_NAME[r.handled_job]}</span>}
        {r.status === 'confirmed' && <span style={{ color: ds.gray, fontSize: 12.5 }}>Accepted</span>}
        {r.status === 'declined' && r.decline_reason && <span style={{ color: ds.gray, fontSize: 12.5 }}>Declined: {r.decline_reason}</span>}
      </div>
      {onOpen && <button type="button" style={{ ...btnG, ...tap, marginTop: 6 }} onClick={() => onOpen(r.id)}>Bill and details</button>}
      {r.pay_to === 'provider' && <DriverBox r={r} setErr={setErr} />}
      {open && canAct && mode === '' && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
          {r.status === 'waiting' && <button type="button" style={disabled({ ...btnP, ...tap }, busy)} disabled={busy} onClick={() => run(() => confirmGuestRequest(r.id))}>Accept</button>}
          <button type="button" style={disabled({ ...(r.status === 'waiting' ? btnG : btnP), ...tap }, busy)} disabled={busy}
            onClick={() => (money_ ? setMode('done') : run(() => doneGuestRequest(r.id, null)))}>Done</button>
          <button type="button" style={{ ...btnG, ...tap }} onClick={() => setMode('decline')}>Decline</button>
        </div>)}
      {mode === 'done' && <DoneBox r={r} busy={busy} onBack={() => setMode('')} onDone={(amount, how, got, acct) => run(async () => { const out = await doneGuestRequest(r.id, amount, how, got, acct); autoPrint(out?.receipt_id); return out })} />}
      {mode === 'decline' && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
          <input style={{ flex: 1, minWidth: 180, ...tap, border: `1px solid ${ds.border}`, borderRadius: 8, padding: '0 10px' }} aria-label="Reason for the guest" placeholder="Reason the guest will see (optional)" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
          <button type="button" style={{ ...btnDanger, ...tap }} disabled={busy} onClick={() => run(() => declineGuestRequest(r.id, reason.trim()))}>Decline</button>
          <button type="button" style={{ ...btnG, ...tap }} onClick={() => setMode('')}>Back</button>
        </div>)}
    </div>
  )
}

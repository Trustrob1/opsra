/**
 * frontend/src/modules/hospitality/ReservationBill.jsx
 * HOSP-2b — the guest's bill inside a booking: room, extras, discounts, payments (receipts), balance, deposit,
 * refunds, voiding (managers) and the confirmation message for WhatsApp. Money is typed in naira, sent as kobo.
 */
import { useCallback, useEffect, useState } from 'react'
import { ds } from '../../utils/ds'
import ReceiptActions from '../invoices/ReceiptActions'   // the same print / PDF / send-by-WhatsApp-or-email buttons Opsra uses everywhere
import { card, lab, inp, btnP, btnG, disabled, errBox, nairaShort } from '../inventory/stockUi'
import {
  getFolio, addCharge, takePayment, refundGuest, voidEntry, voidPayment, getConfirmation, getPaymentAccounts,
  askDiscount, getBookingDiscountRequests, errorCode,
  hospError, hospErrorField, toKobo, toNaira,
} from '../../services/hospitality.service'
import Ic from './BtnIcon'

const METHODS = [['cash', 'Cash'], ['pos', 'POS'], ['bank_transfer', 'Bank transfer'], ['ussd', 'USSD'], ['other', 'Other']]
const money = (k) => nairaShort(toNaira(k))
// Amounts are typed with thousands commas (900,000); the raw digits are kept in state and sent as kobo
const cleanAmt = (v) => { const t = String(v).replace(/[^0-9.]/g, ''); const i = t.indexOf('.'); return i < 0 ? t : `${t.slice(0, i + 1)}${t.slice(i + 1).replace(/\./g, '').slice(0, 2)}` }
const fmtAmt = (v) => { const [w, f] = String(v ?? '').split('.'); const n = w.replace(/^0+(?=\d)/, '').replace(/\B(?=(\d{3})+(?!\d))/g, ','); return f === undefined ? n : `${n}.${f}` }
const row = { display: 'flex', justifyContent: 'space-between', gap: 12, padding: '4px 0', color: ds.dark, fontSize: 14.5 }

const hintStyle = { gridColumn: '1 / -1', margin: 0, fontSize: 13.5, color: ds.gray }

export default function ReservationBill({ reservationId, propertyId, status, canAct, canManage, onChanged }) {
  const [f, setF] = useState(null)
  const [err, setErr] = useState('')
  const [field, setField] = useState('')
  const [busy, setBusy] = useState(false)
  const [mode, setMode] = useState('')   // '' | pay | charge | refund | void
  const [form, setForm] = useState({ amount: '', method: 'cash', reference: '', description: '', kind: 'extra', reason: '' })
  const [target, setTarget] = useState(null)   // { type: 'entry'|'payment', id, label }
  const [msg, setMsg] = useState(null)
  const [copied, setCopied] = useState(false)
  const [accounts, setAccounts] = useState([])   // the property's active banks and POS terminals
  const [acct, setAcct] = useState('')
  const [justPaid, setJustPaid] = useState(null)   // the receipt for the payment just saved
  const [openRcpt, setOpenRcpt] = useState('')    // a payment line whose receipt buttons are showing
  const [reqs, setReqs] = useState([])            // BOOKING-FLOW-1: discounts asked of a manager for this booking
  const [needApproval, setNeedApproval] = useState(false)   // the discount just tried is above the front desk limit

  const load = useCallback(() => { getFolio(reservationId).then(setF).catch((e) => setErr(hospError(e))) }, [reservationId])
  useEffect(() => { load() }, [load])
  const loadReqs = useCallback(() => { getBookingDiscountRequests(reservationId).then(setReqs).catch(() => setReqs([])) }, [reservationId])
  useEffect(() => { loadReqs() }, [loadReqs])
  useEffect(() => { getPaymentAccounts(propertyId, true).then(setAccounts).catch(() => setAccounts([])) }, [propertyId])
  const set = (k, v) => setForm((x) => ({ ...x, [k]: v }))
  // Bank transfers pick a bank account and POS picks a terminal, once the property has set some up
  const wantKind = form.method === 'bank_transfer' ? 'bank' : form.method === 'pos' ? 'pos' : null
  const options = wantKind ? accounts.filter((a) => a.kind === wantKind) : []
  const needAcct = options.length > 0
  const acctId = needAcct && options.some((a) => a.id === acct) ? acct : (options.length === 1 ? options[0].id : '')
  const acctPicker = needAcct && (
    <div><label style={lab} htmlFor="bill-acct">{wantKind === 'bank' ? 'Which bank account' : 'Which POS terminal'}</label>
      <select id="bill-acct" style={{ ...inp, ...(field === 'payment_account_id' ? { borderColor: '#C53030' } : {}) }} value={acctId} onChange={(e) => setAcct(e.target.value)}>
        <option value="">Choose…</option>{options.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}</select></div>)

  const close = () => { setMode(''); setTarget(null); setErr(''); setField(''); setNeedApproval(false) }

  const run = async (fn) => {
    setBusy(true); setErr(''); setField(''); setNeedApproval(false)
    try {
      const out = await fn()
      setF(out?.folio || out)
      setMode(''); setTarget(null); setForm((x) => ({ ...x, amount: '', reference: '', description: '', reason: '' }))
      onChanged()
    } catch (e) { setErr(hospError(e)); setField(hospErrorField(e) || ''); setNeedApproval(errorCode(e) === 'NEEDS_APPROVAL') } finally { setBusy(false) }
  }

  const ask = async () => {
    setBusy(true); setErr('')
    try {
      await askDiscount(reservationId, { amount_kobo: amountKobo, reason: form.description.trim() })
      setNeedApproval(false); setMode(''); setForm((x) => ({ ...x, amount: '', description: '' })); loadReqs()
    } catch (e) { setErr(hospError(e)) } finally { setBusy(false) }
  }

  const openPay = () => { setMode('pay'); setErr(''); set('amount', f && f.balance_kobo > 0 ? String(toNaira(f.deposit_outstanding_kobo || f.balance_kobo)) : '') }
  const showMessage = async () => {
    setErr('')
    try { setMsg(await getConfirmation(reservationId)); setCopied(false) } catch (e) { setErr(hospError(e)) }
  }
  const copy = async () => { try { await navigator.clipboard.writeText(msg.text); setCopied(true) } catch { setErr('Could not copy. Select the text and copy it.') } }

  if (!f) return <div style={card}>{err ? <div style={errBox} role="alert">{err}</div> : 'Loading the bill…'}</div>
  const open = ['confirmed', 'held', 'checked_in', 'checked_out'].includes(status)
  const live = f.entries.filter((e) => !e.voided_at)
  const goodPayments = f.payments.filter((p) => !p.voided_at)
  const amountKobo = toKobo(form.amount)

  // BOOKING-FLOW-1b: say why a button is greyed out
  const payWhy = amountKobo < 1 ? 'Enter the amount the guest is paying.' : (needAcct && !acctId) ? 'Choose the bank account or POS terminal.' : ''
  const chargeWhy = !form.description.trim() ? (form.kind === 'discount' ? 'Say what this discount is for.' : 'Say what this charge is for.') : amountKobo < 1 ? 'Enter the amount.' : ''
  const refundWhy = amountKobo < 1 ? 'Enter the amount to give back.' : form.reason.trim().length < 3 ? 'Give a reason, at least 3 letters.' : (needAcct && !acctId) ? 'Choose the bank account or POS terminal.' : ''
  const voidWhy = form.reason.trim().length < 3 ? 'Say why, at least 3 letters.' : ''
  return (
    <div style={card} aria-label="Bill">
      <div style={{ ...lab, marginBottom: 8 }}>Bill</div>
      {err && <div style={errBox} role="alert">{err}</div>}
      <div style={row}><span>Room</span><span>{money(f.room_kobo)}</span></div>
      {live.filter((e) => e.kind !== 'refund').map((e) => (
        <div key={e.id} style={row}>
          <span>{e.kind === 'discount' ? 'Discount: ' : ''}{e.description}
            {canManage && <button type="button" style={{ ...btnG, minHeight: 28, marginLeft: 8, padding: '0 8px', fontSize: 12 }} onClick={() => { setMode('void'); setTarget({ type: 'entry', id: e.id, label: e.description }) }}><Ic n="void" />Void</button>}</span>
          <span>{e.kind === 'discount' ? '−' : ''}{money(e.amount_kobo)}</span>
        </div>))}
      <div style={{ ...row, fontWeight: 700, borderTop: `1px solid ${ds.border}`, marginTop: 6, paddingTop: 8 }}><span>Total</span><span>{money(f.charges_kobo)}</span></div>
      {goodPayments.map((p) => (
        <div key={p.id}>
        <div style={row}>
          <span>Paid {String(p.method).replace('_', ' ')}{p.payment_account_label ? ` (${p.payment_account_label})` : ''} · {p.number}
            <button type="button" style={{ ...btnG, minHeight: 28, marginLeft: 8, padding: '0 8px', fontSize: 12 }} onClick={() => setOpenRcpt(openRcpt === p.id ? '' : p.id)}><Ic n={openRcpt === p.id ? 'hide' : 'receipt'} />{openRcpt === p.id ? 'Hide receipt' : 'Receipt'}</button>
            {canManage && <button type="button" style={{ ...btnG, minHeight: 28, marginLeft: 8, padding: '0 8px', fontSize: 12 }} onClick={() => { setMode('void'); setTarget({ type: 'payment', id: p.id, label: p.number }) }}><Ic n="void" />Void</button>}</span>
          <span>−{money(Math.round(Number(p.amount) * 100))}</span>
        </div>
        {openRcpt === p.id && <div style={{ padding: '4px 0 8px' }}><ReceiptActions receipt={p} isAdmin={false} onChanged={load} /></div>}
        </div>))}
      {live.filter((e) => e.kind === 'refund').map((e) => <div key={e.id} style={row}><span>Refunded{e.payment_account_label ? ` (${e.payment_account_label})` : ''}: {e.description}</span><span>{money(e.amount_kobo)}</span></div>)}
      <div style={{ ...row, fontWeight: 700, fontSize: 16 }}>
        <span>{f.balance_kobo < 0 ? 'Owed to guest' : 'Balance due'}</span><span>{money(Math.abs(f.balance_kobo))}</span>
      </div>
      {f.deposit_due_kobo > 0 && (
        <div style={{ fontSize: 13.5, color: f.deposit_paid ? '#2F9E5B' : '#C47A00', marginTop: 2 }}>
          {f.deposit_paid ? 'Deposit paid' : `Deposit still due: ${money(f.deposit_outstanding_kobo)} of ${money(f.deposit_due_kobo)}`}
        </div>)}

      {reqs.filter((q) => q.status === 'pending').map((q) => (
        <div key={q.id} role="status" style={{ marginTop: 10, background: '#FFF7E0', border: '1px solid #F0D78A', borderRadius: 10, padding: '10px 12px', color: '#7A5300', fontSize: 14 }}>
          <strong>Waiting for a manager:</strong> {money(q.amount_kobo)} off{q.group_id ? ' for the whole group' : ''} · {q.reason}
        </div>))}
      {reqs.filter((q) => q.status === 'declined').slice(0, 1).map((q) => (
        <div key={q.id} role="status" style={{ marginTop: 10, background: '#FBE4E4', border: '1px solid #F2B8B8', borderRadius: 10, padding: '10px 12px', color: '#8A1C1C', fontSize: 14 }}>
          <strong>A manager declined</strong> {money(q.amount_kobo)} off · {q.reason}{q.decision_note ? ` · “${q.decision_note}”` : ''}
        </div>))}

      {justPaid && !mode && (
        <div role="status" style={{ marginTop: 12, background: '#F0FAF4', border: '1px solid #BFE3CD', borderRadius: 10, padding: 12 }}>
          <div style={{ fontWeight: 600, color: ds.dark, marginBottom: 8 }}>Payment saved · receipt {justPaid.number}</div>
          <ReceiptActions receipt={justPaid} isAdmin={false} onChanged={load} />
          <div style={{ marginTop: 8 }}><button type="button" style={{ ...btnG, minHeight: 32, fontSize: 13 }} onClick={() => setJustPaid(null)}><Ic n="ok" />Done</button></div>
        </div>)}

      {canAct && open && !mode && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12 }}>
          {f.balance_kobo > 0 && <button type="button" style={btnP} onClick={openPay}><Ic n="pay" />Take payment</button>}
          <button type="button" style={btnG} onClick={() => { setMode('charge'); setErr('') }}><Ic n="add" />Add extra or discount</button>
          <button type="button" style={btnG} onClick={showMessage}><Ic n="message" />Booking message</button>
        </div>)}
      {canManage && !mode && f.net_paid_kobo > 0 && (
        <div style={{ marginTop: 8 }}><button type="button" style={btnG} onClick={() => { setMode('refund'); setErr(''); set('amount', '') }}><Ic n="refund" />Refund guest</button></div>)}

      {mode === 'pay' && (
        <div style={{ marginTop: 12, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10, alignItems: 'end' }}>
          <div><label style={lab} htmlFor="pay-a">Amount (₦)</label><input id="pay-a" style={{ ...inp, ...(field === 'amount' ? { borderColor: '#C53030' } : {}) }} inputMode="decimal" value={fmtAmt(form.amount)} onChange={(e) => set('amount', cleanAmt(e.target.value))} /></div>
          <div><label style={lab} htmlFor="pay-m">How they paid</label><select id="pay-m" style={inp} value={form.method} onChange={(e) => set('method', e.target.value)}>{METHODS.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
          {acctPicker}
          <div><label style={lab} htmlFor="pay-r">Reference (optional)</label><input id="pay-r" style={inp} maxLength={200} value={form.reference} onChange={(e) => set('reference', e.target.value)} /></div>
          <div style={{ gridColumn: '1 / -1', display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" style={disabled(btnP, busy || amountKobo < 1 || (needAcct && !acctId))} disabled={busy || amountKobo < 1 || (needAcct && !acctId)} onClick={() => run(async () => { const out = await takePayment(reservationId, { amount_kobo: amountKobo, method: form.method, reference: form.reference.trim() || null, payment_account_id: acctId || null }); setJustPaid(out.receipt); setOpenRcpt(''); return out })}><Ic n="save" />Save payment</button>
            <button type="button" style={btnG} onClick={close}><Ic n="back" />Back</button>
          </div>
          {payWhy && <p role="status" style={hintStyle}>{payWhy}</p>}
        </div>)}

      {mode === 'charge' && (
        <div style={{ marginTop: 12, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10, alignItems: 'end' }}>
          <div><label style={lab} htmlFor="ch-k">Type</label><select id="ch-k" style={inp} value={form.kind} onChange={(e) => set('kind', e.target.value)}><option value="extra">Extra (adds to bill)</option><option value="discount">Discount (reduces bill)</option></select></div>
          <div><label style={lab} htmlFor="ch-d">What for</label><input id="ch-d" style={{ ...inp, ...(field === 'description' ? { borderColor: '#C53030' } : {}) }} maxLength={200} placeholder="Laundry, minibar, airport pickup…" value={form.description} onChange={(e) => set('description', e.target.value)} /></div>
          <div><label style={lab} htmlFor="ch-a">Amount (₦)</label><input id="ch-a" style={{ ...inp, ...(field === 'amount' ? { borderColor: '#C53030' } : {}) }} inputMode="decimal" value={fmtAmt(form.amount)} onChange={(e) => set('amount', cleanAmt(e.target.value))} /></div>
          <div style={{ gridColumn: '1 / -1', display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" style={disabled(btnP, busy || amountKobo < 1 || !form.description.trim())} disabled={busy || amountKobo < 1 || !form.description.trim()} onClick={() => run(() => addCharge(reservationId, { kind: form.kind, description: form.description.trim(), amount_kobo: amountKobo }))}><Ic n="add" />Add to bill</button>
            <button type="button" style={btnG} onClick={close}><Ic n="back" />Back</button>
          </div>
          {chargeWhy && <p role="status" style={hintStyle}>{chargeWhy}</p>}
          {needApproval && !chargeWhy && (
            <div style={{ gridColumn: '1 / -1', display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
              <button type="button" style={disabled(btnP, busy)} disabled={busy} onClick={ask}><Ic n="approve" />Ask a manager to approve</button>
              <span style={{ fontSize: 13.5, color: ds.gray }}>The manager gets it on their phone or laptop. It goes on the bill once they approve.</span>
            </div>)}
        </div>)}

      {mode === 'refund' && (
        <div style={{ marginTop: 12, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10, alignItems: 'end' }}>
          <div><label style={lab} htmlFor="rf-a">Amount (₦, up to {money(f.net_paid_kobo)})</label><input id="rf-a" style={{ ...inp, ...(field === 'amount' ? { borderColor: '#C53030' } : {}) }} inputMode="decimal" value={fmtAmt(form.amount)} onChange={(e) => set('amount', cleanAmt(e.target.value))} /></div>
          <div><label style={lab} htmlFor="rf-m">Paid back by</label><select id="rf-m" style={inp} value={form.method} onChange={(e) => set('method', e.target.value)}>{METHODS.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
          {acctPicker}
          <div><label style={lab} htmlFor="rf-r">Reason</label><input id="rf-r" style={{ ...inp, ...(field === 'reason' ? { borderColor: '#C53030' } : {}) }} maxLength={200} value={form.reason} onChange={(e) => set('reason', e.target.value)} /></div>
          <div style={{ gridColumn: '1 / -1', display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" style={disabled(btnP, busy || amountKobo < 1 || form.reason.trim().length < 3 || (needAcct && !acctId))} disabled={busy || amountKobo < 1 || form.reason.trim().length < 3 || (needAcct && !acctId)} onClick={() => run(() => refundGuest(reservationId, { amount_kobo: amountKobo, method: form.method, reason: form.reason.trim(), payment_account_id: acctId || null }))}><Ic n="refund" />Record refund</button>
            <button type="button" style={btnG} onClick={close}><Ic n="back" />Back</button>
          </div>
          {refundWhy && <p role="status" style={hintStyle}>{refundWhy}</p>}
          <p style={{ gridColumn: '1 / -1', margin: 0, fontSize: 13, color: ds.gray }}>This records money you have already handed back. It does not move any money by itself.</p>
        </div>)}

      {mode === 'void' && target && (
        <div style={{ marginTop: 12 }}>
          <label style={lab} htmlFor="vd-r">Why void {target.label}?</label>
          <input id="vd-r" style={{ ...inp, ...(field === 'reason' ? { borderColor: '#C53030' } : {}) }} maxLength={300} value={form.reason} onChange={(e) => set('reason', e.target.value)} />
          <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
            <button type="button" style={disabled(btnP, busy || form.reason.trim().length < 3)} disabled={busy || form.reason.trim().length < 3}
              onClick={() => run(() => (target.type === 'entry' ? voidEntry(target.id, form.reason.trim()) : voidPayment(target.id, form.reason.trim())))}><Ic n="void" />Void it</button>
            <button type="button" style={btnG} onClick={close}><Ic n="back" />Keep it</button>
          </div>
          {voidWhy && <p role="status" style={{ margin: '8px 0 0', fontSize: 13.5, color: ds.gray }}>{voidWhy}</p>}
        </div>)}

      {msg && (
        <div style={{ marginTop: 12, background: '#F7F8FA', border: `1px solid ${ds.border}`, borderRadius: 10, padding: 12 }}>
          <pre style={{ margin: 0, whiteSpace: 'pre-wrap', fontFamily: ds.fontDm, fontSize: 14, color: ds.dark }}>{msg.text}</pre>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
            <button type="button" style={btnG} onClick={copy}><Ic n={copied ? 'ok' : 'copy'} />{copied ? 'Copied' : 'Copy message'}</button>
            {msg.wa_link
              ? <a href={`${msg.wa_link}?text=${encodeURIComponent(msg.text)}`} target="_blank" rel="noopener noreferrer" style={{ ...btnP, textDecoration: 'none', display: 'inline-flex', alignItems: 'center' }}>Open in WhatsApp</a>
              : <span style={{ color: ds.gray, fontSize: 13.5, alignSelf: 'center' }}>Add the guest’s phone number to send by WhatsApp.</span>}
            <button type="button" style={btnG} onClick={() => setMsg(null)}><Ic n="close" />Close</button>
          </div>
        </div>)}
    </div>
  )
}

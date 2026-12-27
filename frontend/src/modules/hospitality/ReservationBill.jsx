/**
 * frontend/src/modules/hospitality/ReservationBill.jsx
 * HOSP-2b / LEDGER-4 — the money side of a booking: the money strip, take payment or advance, extras and discounts, returning or
 * keeping money, voiding (managers), the booking message and the statement. The booking screen decides where each part sits
 * (children is a function given those parts). Money is typed in naira, sent as kobo.
 */
import { depositBox, panelNeeded } from './cautionLogic'   // CAUTION-2
import StaffTip from './StaffTip'   // STAFF-TIPS-1
import { looksLikeDeposit } from './tipLogic'
import { CautionNote, printCaution } from './CautionUi'
import { useCallback, useEffect, useRef, useState } from 'react'
import { autoPrint } from '../invoices/printSlip'   // PRINT-AUTO-1
import AutoPrintSwitch from '../invoices/AutoPrintSwitch'
import { Gift } from 'lucide-react'
import { statement, headline } from './statement'
import { ds } from '../../utils/ds'
import ReceiptActions from '../invoices/ReceiptActions'   // the same print / PDF / send-by-WhatsApp-or-email buttons Opsra uses everywhere
import { card, lab, inp, btnP, btnG, disabled, errBox, nairaShort } from '../inventory/stockUi'
import {
  getFolio, addCharge, takePayment, refundGuest, keepMoney, isoToday, voidEntry, voidPayment, getConfirmation, getPaymentAccounts,
  askDiscount, getBookingDiscountRequests, getRoomComp, errorCode,
  hospError, hospErrorField, toKobo, toNaira,
} from '../../services/hospitality.service'
import Ic from './BtnIcon'
import { isHours, countdown, durationText } from './shortStayLogic'
import StatementSend from './StatementSend'
import PrintLedger from './PrintLedger'
import { Dialog } from './BookingScreenParts'
import { RoomComp } from './Complimentary'

const METHODS = [['cash', 'Cash'], ['pos', 'POS'], ['bank_transfer', 'Bank transfer'], ['ussd', 'USSD'], ['other', 'Other']]
const money = (k) => nairaShort(toNaira(k))
// Amounts are typed with thousands commas (900,000); the raw digits are kept in state and sent as kobo
const cleanAmt = (v) => { const t = String(v).replace(/[^0-9.]/g, ''); const i = t.indexOf('.'); return i < 0 ? t : `${t.slice(0, i + 1)}${t.slice(i + 1).replace(/\./g, '').slice(0, 2)}` }
const fmtAmt = (v) => { const [w, f] = String(v ?? '').split('.'); const n = w.replace(/^0+(?=\d)/, '').replace(/\B(?=(\d{3})+(?!\d))/g, ','); return f === undefined ? n : `${n}.${f}` }

const hintStyle = { gridColumn: '1 / -1', margin: 0, fontSize: 13.5, color: ds.gray }

const AHEAD = ['confirmed', 'held', 'checked_in']
const small = { ...btnG, minHeight: 28, padding: '0 8px', fontSize: 12 }
const PAID_TINT = ['#EAF7EF', '#136B3A']
const boxLink = (color) => ({ border: 0, background: 'none', padding: '4px 0', color, font: 'inherit', fontWeight: 800, textDecoration: 'underline', cursor: 'pointer' })
const OWES = '#9B1C1C'          // money owed is always red
const TONE = { held: ['#FFF7E0', '#7A5300'], owing: ['#FBE4E4', '#9B1C1C'], left: ['#fff', ds.dark], paid: ['#DDF3E6', '#136B3A'] }
const shortDay = (d) => new Date(`${d}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
const signed = (k) => `${k < 0 ? '−' : ''}${money(Math.abs(k))}`

/** A short stay in house: the time left, or how far over, kept current. */
function TimeLeft({ stay }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30000); return () => clearInterval(t) }, [])
  const c = countdown(stay, now)
  const [bg, fg] = c.over ? TONE.owing : ['#E4EDFD', ds.tealDark]
  return (
    <div style={{ flex: 1, minWidth: 0, background: bg, padding: '16px 20px' }}>
      <div style={{ fontSize: 13, color: fg, fontWeight: 700 }}>{c.over ? 'Over time' : 'Time left'}</div>
      <div style={{ fontSize: 28, fontWeight: 800, color: fg, whiteSpace: 'nowrap' }}>{durationText(Math.abs(new Date(stay.end_at).getTime() - now) / 60000)}</div>
    </div>)
}

/** Bill, paid, and where the money stands, across the top. On wide screens it is the top of the card that holds the action bar. */
function MoneyStrip({ f, status, phone, stay, dep }) {
  const h = headline(f, status)
  const ended = ['cancelled', 'no_show'].includes(status)
  const overdue = h.tone === 'owing' && status === 'checked_out'
  // CAUTION-2: the third box is the guest's own money (their wallet); the fourth is the caution deposit, never mixed with it
  const credit = h.tone === 'left' || h.tone === 'held'
  const wallet = h.tone !== 'owing' && !(ended && f.kept_kobo > 0)
  const [bg, fg] = h.tone === 'owing' ? TONE.owing : credit ? TONE.held : TONE.paid
  const box = depositBox(dep, money)
  const [cbg, cfg] = !box ? [] : box.tone === 'wait' ? TONE.held : box.tone === 'done' ? TONE.paid : ['#EEF3FE', '#1D4FB8']
  let note = ''
  if (h.tone === 'owing') note = overdue ? 'The guest has left' : ['confirmed', 'held', 'checked_in'].includes(status) ? 'Due by check-out' : ''
  if (h.tone === 'held') note = 'To be returned'
  if (h.tone === 'paid' && wallet) note = 'All settled'
  if (h.tone === 'left') note = f.set_aside_kobo > 0 ? `${money(Math.max(0, f.free_kobo))} free to spend · ${money(f.set_aside_kobo)} for nights to come` : 'Guest’s money left over'
  const deposit = f.deposit_due_kobo > 0 && !f.deposit_paid ? `Deposit still due: ${money(f.deposit_outstanding_kobo)}` : ''
  // the Bill is the one box with no colour; Paid is soft green
  const fig = (label, value, extra, tint) => {
    const [back, ink] = tint || [undefined, undefined]
    return (
      <div style={{ flex: 1, minWidth: 0, padding: phone ? '10px 14px' : '16px 20px', background: back }}>
        <div style={{ fontSize: 13, color: ink || ds.gray, fontWeight: tint ? 700 : 600 }}>{label}</div>
        <div style={{ fontSize: phone ? 18 : 28, fontWeight: 800, color: ink || ds.dark }}>{value}</div>
        {extra && <div style={{ fontSize: 12.5, color: ink || ds.gray }}>{extra}</div>}
      </div>)
  }
  return (
    <div style={{ ...(phone ? { ...card, padding: 0 } : { borderRadius: `${ds.radius.xl}px ${ds.radius.xl}px 0 0` }), overflow: 'hidden', display: 'flex', flexDirection: phone ? 'column' : 'row' }} aria-label="Money">
      <div style={{ display: 'flex', flex: 2, order: phone ? 2 : 0 }}>
        {fig(ended ? 'Bought' : 'Bill', money(ended ? f.used_kobo : f.charges_kobo))}
        <div style={{ width: 1, background: ds.border }} />
        {fig('Paid', money(f.paid_kobo), f.refunded_kobo > 0 ? `Returned ${money(f.refunded_kobo)}` : '', PAID_TINT)}
      </div>
      <div style={{ flex: 1.3, background: bg, padding: phone ? '12px 14px' : '16px 20px' }}>
        <div style={{ fontSize: 13, color: fg, fontWeight: 700 }}>{wallet ? 'Wallet' : h.label}</div>
        <div style={{ fontSize: 28, fontWeight: 800, color: fg }}>{money(h.kobo)}</div>
        {note && <div style={{ fontSize: 12.5, color: fg }}>{note}</div>}
        {deposit && <div style={{ fontSize: 12.5, color: fg }}>{deposit}</div>}
      </div>
      {box && (
        <div style={{ flex: 1.3, minWidth: 0, order: phone ? 3 : 0, background: cbg, padding: phone ? '12px 14px' : '16px 20px' }}>
          <div style={{ fontSize: 13, color: cfg, fontWeight: 700 }}>Caution deposit</div>
          <div style={{ fontSize: 28, fontWeight: 800, color: cfg }}>{money(box.kobo)}</div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'baseline', fontSize: 12.5, color: cfg }}>
            <span>{box.note}</span>
            {dep.deposit && <button type="button" style={boxLink(cfg)} onClick={() => printCaution(dep.reservation_id).catch(() => window.alert('The slip could not be printed. Please try again.'))}>Print slip</button>}
            {panelNeeded(dep) && <button type="button" style={boxLink(cfg)} onClick={() => document.getElementById('caution-panel')?.scrollIntoView({ behavior: 'smooth', block: 'center' })}>Open</button>}
          </div>
        </div>)}
      {!phone && status === 'checked_in' && isHours(stay) && stay.end_at && <TimeLeft stay={stay} />}
    </div>
  )
}

export default function ReservationBill({ reservation, version, request, phone, canAct, canManage, onChanged, onOpenForm, dep = null, children }) {
  const wide = !phone
  const reservationId = reservation.id
  const propertyId = reservation.property_id
  const status = reservation.status
  const [f, setF] = useState(null)
  const [err, setErr] = useState('')
  const [field, setField] = useState('')
  const [busy, setBusy] = useState(false)
  const [mode, setMode] = useState('')   // '' | pay | advance | charge | refund | keep | void
  const [form, setForm] = useState({ amount: '', method: '', reference: '', description: '', kind: 'extra', reason: '' })
  const [target, setTarget] = useState(null)   // { type: 'entry'|'payment', id, label }
  const [msg, setMsg] = useState(null)
  const [copied, setCopied] = useState(false)
  const [accounts, setAccounts] = useState([])   // the property's active banks and POS terminals
  const [acct, setAcct] = useState('')
  const [justPaid, setJustPaid] = useState(null)   // the receipt for the payment just saved
  const [openRcpt, setOpenRcpt] = useState('')    // a payment line whose receipt buttons are showing
  const [reqs, setReqs] = useState([])            // BOOKING-FLOW-1: discounts asked of a manager for this booking
  const [needApproval, setNeedApproval] = useState(false)   // the discount just tried is above the front desk limit
  const [freeing, setFreeing] = useState(false)             // REPORTS-4a: the "Which nights are free?" window
  const [freeWaiting, setFreeWaiting] = useState(0)         // nights waiting for a manager

  const load = useCallback(() => { getFolio(reservationId).then(setF).catch((e) => setErr(hospError(e))) }, [reservationId])
  useEffect(() => { load() }, [load, version])
  const loadReqs = useCallback(() => { getBookingDiscountRequests(reservationId).then(setReqs).catch(() => setReqs([])) }, [reservationId])
  useEffect(() => { loadReqs() }, [loadReqs])
  const loadFree = useCallback(() => {
    if (canAct) getRoomComp(reservationId).then((r) => setFreeWaiting((r?.nights || []).filter((n) => n.state === 'waiting').length)).catch(() => {})
  }, [reservationId, canAct])
  useEffect(() => { loadFree() }, [loadFree, version])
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

  const open_ = (m, amount = '') => { onOpenForm(); setMode(m); setErr(''); setField(''); setForm((x) => ({ ...x, amount, reason: '', method: '' })) }
  const openPay = () => open_('pay', f && f.balance_kobo > 0 ? String(toNaira(f.deposit_outstanding_kobo || f.balance_kobo)) : '')
  const openRefund = (kobo) => { const k = typeof kobo === 'number' ? kobo : f?.held_kobo; open_('refund', k > 0 ? String(toNaira(k)) : '') }
  // the booking panel can ask for a form: "Take payment" or "Return the money" on a stopped check-out
  const asked = useRef(0)
  // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per request (asked.current)
  useEffect(() => {
    if (!request || !f || request.n === asked.current) return
    asked.current = request.n
    if (request.mode === 'pay') openPay(); else if (request.mode === 'charge') open_('charge'); else if (request.mode === 'refund') openRefund()
    else if (request.mode === 'refund-out') {      // before check-out: what the hotel would still hold once the guest leaves
      const today = isoToday()
      // TONIGHT-1: an in-house guest's bill already counts tonight, so leaving today hands tonight back too
      const tonight = reservation.status === 'checked_in' ? Number((reservation.nightly_rates || []).find((n) => String(n.date).slice(0, 10) === today)?.rate_kobo) || 0 : 0
      openRefund(today > reservation.check_in && today < reservation.check_out ? f.left_kobo + tonight : f.free_kobo)    // leaving early drops the unused nights
    } else if (request.mode === 'close') { close(); setMsg(null) }
  })
  const showMessage = async () => {
    setErr('')
    try { setMsg(await getConfirmation(reservationId)); setCopied(false) } catch (e) { setErr(hospError(e)) }
  }
  const copy = async () => { try { await navigator.clipboard.writeText(msg.text); setCopied(true) } catch { setErr('Could not copy. Select the text and copy it.') } }

  if (!f) return children({ summary: <div style={card}>{err ? <div style={errBox} role="alert">{err}</div> : 'Loading the bill…'}</div>, menu: [] })
  const open = ['confirmed', 'held', 'checked_in', 'checked_out'].includes(status)
  const ahead = AHEAD.includes(status)
  const amountKobo = toKobo(form.amount)

  // BOOKING-FLOW-1b: say why a button is greyed out
  const payWhy = amountKobo < 1 ? 'Enter the amount the guest is paying.' : !form.method ? 'Choose how they paid.' : (needAcct && !acctId) ? 'Choose the bank account or POS terminal.' : ''
  const chargeWhy = !form.description.trim() ? (form.kind === 'discount' ? 'Say what this discount is for.' : 'Say what this charge is for.') : amountKobo < 1 ? 'Enter the amount.' : ''
  const refundWhy = amountKobo < 1 ? 'Enter the amount to give back.' : !form.method ? 'Choose how it was paid back.' : form.reason.trim().length < 3 ? 'Give a reason, at least 3 letters.' : (needAcct && !acctId) ? 'Choose the bank account or POS terminal.' : ''
  const voidWhy = form.reason.trim().length < 3 ? 'Say why, at least 3 letters.' : ''

  const savePay = () => {
    run(async () => { const out = await takePayment(reservationId, { amount_kobo: amountKobo, method: form.method, reference: form.reference.trim() || null, payment_account_id: acctId || null, advance: mode === 'advance' }); setJustPaid(out.receipt); setOpenRcpt(''); autoPrint(out.receipt?.id); return out })
  }

  // ---- the money buttons: the action bar (or the bottom bar on a phone), the statement and the More menu share them out
  const big = { whiteSpace: 'nowrap', ...(phone ? { minHeight: 44, flex: 1, padding: '0 6px' } : { minHeight: 54, padding: '0 24px', fontSize: 17, fontWeight: 800 }) }
  const owing = canAct && open && f.balance_kobo > 0
  const pay = owing && <button type="button" style={{ ...(phone ? btnG : btnP), ...big }} onClick={openPay}><Ic n="pay" size={phone ? 16 : 20} />Take payment{phone ? '' : ` · ${money(f.balance_kobo)}`}</button>
  const advance = canAct && ahead && <button type="button" style={{ ...btnG, ...big }} onClick={() => open_('advance')}><Ic n="pay" />Take advance</button>
  const ret = canManage && f.held_kobo > 0 && (<>
    {['cancelled', 'no_show'].includes(status) && <button type="button" style={{ ...btnG, ...big }} onClick={() => open_('keep')}><Ic n="ok" />Keep it</button>}
    <button type="button" style={{ ...btnP, ...big }} onClick={openRefund}><Ic n="refund" />Return {money(f.held_kobo)}</button>
  </>)
  const menu = []
  if (canAct && open) menu.push({ key: 'msg', group: 'change', icon: 'message', title: 'Booking message', sub: 'Copy it or send on WhatsApp', run: showMessage })
  if (canManage && f.net_paid_kobo > 0 && f.held_kobo <= 0) menu.push({ key: 'ref', group: 'change', icon: 'refund', title: 'Return money', sub: `${money(f.net_paid_kobo)} paid on this booking`, run: openRefund })

  const waiting = reqs.filter((q) => q.status === 'pending')
  const declined = reqs.filter((q) => q.status === 'declined').slice(0, 1)
  const notices = (freeWaiting > 0 || waiting.length > 0 || declined.length > 0 || (justPaid && !mode) || (err && !mode && !msg)) && (
    <div style={{ display: 'grid', gap: 10 }}>
      {err && !mode && !msg && <div style={{ ...errBox, marginBottom: 0 }} role="alert">{err}</div>}
      {freeWaiting > 0 && (
        <div role="status" style={{ background: '#FFF7E0', border: '1px solid #F0D78A', borderRadius: 10, padding: '10px 12px', color: '#7A5300', fontSize: 14 }}>
          <strong>Waiting for a manager:</strong> {freeWaiting} complimentary night{freeWaiting === 1 ? '' : 's'}
        </div>)}
      {waiting.map((q) => (
        <div key={q.id} role="status" style={{ background: '#FFF7E0', border: '1px solid #F0D78A', borderRadius: 10, padding: '10px 12px', color: '#7A5300', fontSize: 14 }}>
          <strong>Waiting for a manager:</strong> {money(q.amount_kobo)} off{q.group_id ? ' for the whole group' : ''} · {q.reason}
        </div>))}
      {declined.map((q) => (
        <div key={q.id} role="status" style={{ background: '#FBE4E4', border: '1px solid #F2B8B8', borderRadius: 10, padding: '10px 12px', color: '#8A1C1C', fontSize: 14 }}>
          <strong>A manager declined</strong> {money(q.amount_kobo)} off · {q.reason}{q.decision_note ? ` · “${q.decision_note}”` : ''}
        </div>))}
      {justPaid && !mode && (
        <div role="status" style={{ background: '#F0FAF4', border: '1px solid #BFE3CD', borderRadius: 10, padding: 12 }}>
          <div style={{ fontWeight: 600, color: ds.dark, marginBottom: 8 }}>Payment saved · receipt {justPaid.number}</div>
          <ReceiptActions receipt={justPaid} isAdmin={false} onChanged={load} />
          <AutoPrintSwitch />
          <div style={{ marginTop: 8 }}><button type="button" style={{ ...btnG, minHeight: 32, fontSize: 13 }} onClick={() => setJustPaid(null)}><Ic n="ok" />Done</button></div>
        </div>)}
    </div>)

  const titles = { pay: 'Take payment', advance: 'Take advance', charge: 'Add extra or discount', refund: 'Return money', void: 'Void this line', keep: 'Keep the money' }
  const body = !(mode || msg) ? null : (
    <div style={{ display: 'grid', gap: 10 }}>
      {err && <div style={{ ...errBox, marginBottom: 0 }} role="alert">{err}</div>}
      {(mode === 'pay' || mode === 'advance') && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10, alignItems: 'end' }}>
          <div><label style={lab} htmlFor="pay-a">Amount (₦)</label><input id="pay-a" style={{ ...inp, ...(field === 'amount' ? { borderColor: '#C53030' } : {}) }} inputMode="decimal" value={fmtAmt(form.amount)} onChange={(e) => { set('amount', cleanAmt(e.target.value)) }} /></div>
          <div><label style={lab} htmlFor="pay-m">How they paid</label><select id="pay-m" style={inp} value={form.method} onChange={(e) => set('method', e.target.value)}><option value="">Choose…</option>{METHODS.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
          {acctPicker}
          <div><label style={lab} htmlFor="pay-r">Reference (optional)</label><input id="pay-r" style={inp} maxLength={200} value={form.reference} onChange={(e) => set('reference', e.target.value)} /></div>
          <div style={{ gridColumn: '1 / -1', display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" style={disabled(btnP, busy || !!payWhy)} disabled={busy || !!payWhy} onClick={savePay}><Ic n="save" />{mode === 'advance' ? 'Save advance' : 'Save payment'}</button>
            <button type="button" style={btnG} onClick={close}><Ic n="back" />Back</button>
          </div>
          {payWhy && <p role="status" style={hintStyle}>{payWhy}</p>}
          {mode === 'advance' && <p style={hintStyle}>Money paid ahead. What the guest spends comes off it, and what is not used goes back to them.</p>}
        </div>)}

      {mode === 'charge' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10, alignItems: 'end' }}>
          <div><label style={lab} htmlFor="ch-k">Type</label><select id="ch-k" style={inp} value={form.kind} onChange={(e) => set('kind', e.target.value)}><option value="extra">Extra (adds to bill)</option><option value="discount">Discount (reduces bill)</option></select></div>
          <div><label style={lab} htmlFor="ch-d">What for</label><input id="ch-d" style={{ ...inp, ...(field === 'description' ? { borderColor: '#C53030' } : {}) }} maxLength={200} placeholder="Laundry, minibar, airport pickup…" value={form.description} onChange={(e) => set('description', e.target.value)} /></div>
          <div><label style={lab} htmlFor="ch-a">Amount (₦)</label><input id="ch-a" style={{ ...inp, ...(field === 'amount' ? { borderColor: '#C53030' } : {}) }} inputMode="decimal" value={fmtAmt(form.amount)} onChange={(e) => set('amount', cleanAmt(e.target.value))} /></div>
          {/* STAFF-TIPS-1: a deposit entered as an extra is counted as earnings */}
          {looksLikeDeposit(form.kind, form.description) && (
            <div style={{ gridColumn: '1 / -1', display: 'grid', gap: 8 }}>
              <StaffTip title={dep?.deposit ? 'The caution deposit is already recorded.' : 'This looks like a deposit.'}>
                {dep?.deposit ? 'If this is the same deposit, adding it here would charge the guest again.'
                  : dep?.needed ? 'Caution deposits are recorded under Caution deposit, so they aren’t counted as earnings.'
                    : 'Extras are counted as earnings. A caution deposit shouldn’t be added here; this booking has no deposit amount set.'}
              </StaffTip>
              {!dep?.deposit && dep?.needed && canAct && (
                <div><button type="button" style={{ ...btnP, minHeight: 44 }} onClick={() => { close(); setForm((x) => ({ ...x, amount: '', description: '' })); setTimeout(() => document.getElementById('caution-panel')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 60) }}><Ic n="save" />Record as deposit</button></div>)}
            </div>)}
          <div style={{ gridColumn: '1 / -1', display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" style={disabled(looksLikeDeposit(form.kind, form.description) ? btnG : btnP, busy || amountKobo < 1 || !form.description.trim())} disabled={busy || amountKobo < 1 || !form.description.trim()} onClick={() => run(() => addCharge(reservationId, { kind: form.kind, description: form.description.trim(), amount_kobo: amountKobo }))}><Ic n="add" />{looksLikeDeposit(form.kind, form.description) ? 'Add as extra anyway' : 'Add to bill'}</button>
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
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10, alignItems: 'end' }}>
          <div><label style={lab} htmlFor="rf-a">Amount (₦, up to {money(f.net_paid_kobo)})</label><input id="rf-a" style={{ ...inp, ...(field === 'amount' ? { borderColor: '#C53030' } : {}) }} inputMode="decimal" value={fmtAmt(form.amount)} onChange={(e) => set('amount', cleanAmt(e.target.value))} /></div>
          <div><label style={lab} htmlFor="rf-m">Paid back by</label><select id="rf-m" style={inp} value={form.method} onChange={(e) => set('method', e.target.value)}><option value="">Choose…</option>{METHODS.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
          {acctPicker}
          <div><label style={lab} htmlFor="rf-r">Reason</label><input id="rf-r" style={{ ...inp, ...(field === 'reason' ? { borderColor: '#C53030' } : {}) }} maxLength={200} value={form.reason} onChange={(e) => set('reason', e.target.value)} /></div>
          <div style={{ gridColumn: '1 / -1', display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" style={disabled(btnP, busy || !!refundWhy)} disabled={busy || !!refundWhy} onClick={() => run(() => refundGuest(reservationId, { amount_kobo: amountKobo, method: form.method, reason: form.reason.trim(), payment_account_id: acctId || null }))}><Ic n="refund" />Record refund</button>
            <button type="button" style={btnG} onClick={close}><Ic n="back" />Back</button>
          </div>
          {refundWhy && <p role="status" style={hintStyle}>{refundWhy}</p>}
          <p style={{ gridColumn: '1 / -1', margin: 0, fontSize: 13, color: ds.gray }}>This records money you have already handed back. It does not move any money by itself.</p>
        </div>)}

      {mode === 'void' && target && (
        <div>
          <label style={lab} htmlFor="vd-r">Why void {target.label}?</label>
          <input id="vd-r" style={{ ...inp, ...(field === 'reason' ? { borderColor: '#C53030' } : {}) }} maxLength={300} value={form.reason} onChange={(e) => set('reason', e.target.value)} />
          <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
            <button type="button" style={disabled(btnP, busy || form.reason.trim().length < 3)} disabled={busy || form.reason.trim().length < 3}
              onClick={() => run(() => (target.type === 'entry' ? voidEntry(target.id, form.reason.trim()) : voidPayment(target.id, form.reason.trim())))}><Ic n="void" />Void it</button>
            <button type="button" style={btnG} onClick={close}><Ic n="back" />Keep it</button>
          </div>
          {voidWhy && <p role="status" style={{ margin: '8px 0 0', fontSize: 13.5, color: ds.gray }}>{voidWhy}</p>}
        </div>)}

      {mode === 'keep' && (
        <div>
          <label style={lab} htmlFor="kp-r">Why is the hotel keeping {money(f.held_kobo)}?</label>
          <input id="kp-r" style={inp} maxLength={200} value={form.reason} onChange={(e) => set('reason', e.target.value)} placeholder="For example: cancelled on the day of arrival" />
          <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
            <button type="button" style={disabled(btnP, busy || !!voidWhy)} disabled={busy || !!voidWhy} onClick={() => run(() => keepMoney(reservationId, form.reason.trim()))}><Ic n="ok" />Keep {money(f.held_kobo)}</button>
            <button type="button" style={btnG} onClick={close}><Ic n="back" />Back</button>
          </div>
          {voidWhy && <p role="status" style={{ margin: '8px 0 0', fontSize: 13.5, color: ds.gray }}>{voidWhy}</p>}
        </div>)}

      {msg && !mode && (
        <div style={{ background: '#F7F8FA', border: `1px solid ${ds.border}`, borderRadius: 10, padding: 12 }}>
          <pre style={{ margin: 0, whiteSpace: 'pre-wrap', fontFamily: ds.fontDm, fontSize: 14, color: ds.dark }}>{msg.text}</pre>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
            <button type="button" style={btnG} onClick={copy}><Ic n={copied ? 'ok' : 'copy'} />{copied ? 'Copied' : 'Copy message'}</button>
            {msg.wa_link
              ? <a href={`${msg.wa_link}?text=${encodeURIComponent(msg.text)}`} target="_blank" rel="noopener noreferrer" style={{ ...btnP, textDecoration: 'none', display: 'inline-flex', alignItems: 'center' }}>Open in WhatsApp</a>
              : <span style={{ color: ds.gray, fontSize: 13.5, alignSelf: 'center' }}>Add the guest’s phone number to send by WhatsApp.</span>}
            <button type="button" style={btnG} onClick={() => setMsg(null)}><Ic n="close" />Close</button>
          </div>
        </div>)}
    </div>)
  const stands = f.balance_kobo > 0 && <span style={{ color: OWES, fontWeight: 700 }}> · still to pay {money(f.balance_kobo)}</span>
  const dialog = body && (
    <Dialog title={mode ? titles[mode] : 'Booking message'} subtitle={<>{reservation.guest_name}{stands}</>} phone={phone} width={mode === 'charge' ? 640 : 520} onClose={() => { close(); setMsg(null) }}>{body}</Dialog>)

  // ---- the statement
  const s = statement(reservation, f, isoToday(), dep?.deposit)
  const actions = (x) => (
    <>
      {x.payment && <button type="button" style={small} aria-expanded={openRcpt === x.payment.id} onClick={() => setOpenRcpt(openRcpt === x.payment.id ? '' : x.payment.id)}><Ic n={openRcpt === x.payment.id ? 'hide' : 'receipt'} />Receipt</button>}
      {canManage && x.payment && <button type="button" style={small} onClick={() => { open_('void'); setTarget({ type: 'payment', id: x.payment.id, label: x.payment.number }) }}><Ic n="void" />Void</button>}
      {canManage && x.entry && x.entry.kind !== 'refund' && <button type="button" style={small} onClick={() => { open_('void'); setTarget({ type: 'entry', id: x.entry.id, label: x.entry.description }) }}><Ic n="void" />Void</button>}
    </>)
  const receiptFor = (x) => x.payment && openRcpt === x.payment.id && <div style={{ padding: '6px 0 2px', gridColumn: '1 / -1', width: '100%' }}><ReceiptActions receipt={x.payment} isAdmin={false} onChanged={load} /></div>
  const cols = { display: 'grid', gridTemplateColumns: '56px minmax(0,1fr) 84px 84px 112px', columnGap: 10, alignItems: 'start' }
  const num = { textAlign: 'right', whiteSpace: 'nowrap' }
  const line = (x, coming) => (wide ? (
    <div key={x.key} role="row" style={{ ...cols, padding: '9px 16px', borderTop: `1px ${coming ? 'dashed #B9C0CC' : `solid ${ds.border}`}`, fontSize: 14, color: ds.dark }}>
      <span role="cell">{shortDay(x.date)}</span>
      <span role="cell"><span style={{ fontWeight: 600 }}>{x.title}</span>{x.sub && <span style={{ display: 'block', fontSize: 12, color: ds.gray }}>{x.sub}</span>}{!coming && <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: x.payment || x.entry ? 4 : 0 }}>{actions(x)}</span>}</span>
      <span role="cell" style={num}>{x.charge ? signed(x.charge) : ''}</span>
      <span role="cell" style={{ ...num, color: x.paid > 0 ? '#136B3A' : undefined, fontWeight: x.paid ? 700 : 400 }}>{x.paid ? signed(x.paid) : ''}</span>
      <span role="cell" style={{ ...num, color: x.left < 0 ? OWES : undefined, fontWeight: x.left < 0 ? 700 : 400 }}>{x.left < 0 ? `owes ${money(-x.left)}` : money(x.left)}</span>
      {receiptFor(x)}
    </div>
  ) : (
    <div key={x.key} style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 10, padding: '10px 14px', borderTop: `1px ${coming ? 'dashed #B9C0CC' : `solid ${ds.border}`}` }}>
      <div style={{ minWidth: 0, flex: '1 1 150px' }}>
        <div style={{ fontWeight: 600, fontSize: 14, color: coming ? ds.gray : ds.dark }}>{x.title}</div>
        <div style={{ fontSize: 12, color: ds.gray }}>{[shortDay(x.date), x.sub].filter(Boolean).join(' · ')}</div>
        {!coming && (x.payment || x.entry) && <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 4 }}>{actions(x)}</div>}
      </div>
      <div style={{ textAlign: 'right' }}>
        <div style={{ fontWeight: 700, fontSize: 14, color: x.paid > 0 ? '#136B3A' : coming ? ds.gray : ds.dark }}>{x.paid > 0 ? `+${money(x.paid)}` : signed(x.paid || x.charge)}</div>
        <div style={{ fontSize: 12, color: x.left < 0 ? OWES : ds.gray }}>{x.left < 0 ? `owes ${money(-x.left)}` : `left ${money(x.left)}`}</div>
      </div>
      {receiptFor(x)}
    </div>
  ))
  const end = s.ahead.length ? s.ahead[s.ahead.length - 1].left : s.rows.length ? s.rows[s.rows.length - 1].left : 0
  const toolBtn = { ...btnG, minHeight: 44, padding: '0 12px', whiteSpace: 'nowrap' }
  const table = (
    <div style={{ ...card, padding: 0 }} role={wide ? 'table' : undefined} aria-label="Statement">
      <div style={{ padding: '10px 16px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <h2 style={{ margin: 0, fontWeight: 700, fontSize: 17, color: ds.dark }}>Statement</h2>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          {canAct && open && <button type="button" style={toolBtn} onClick={() => open_('charge')}><Ic n="add" />{phone ? 'Extra' : 'Add extra'}</button>}
          {/* on a phone the advance sits in the bottom bar, unless Take payment is there instead */}
          {canAct && ahead && (wide || owing) && <button type="button" style={toolBtn} onClick={() => open_('advance')}><Ic n="pay" />{phone ? 'Advance' : 'Take advance'}</button>}
          {canAct && open && <button type="button" style={toolBtn} onClick={() => { onOpenForm(); setFreeing(true) }}><Gift size={15} aria-hidden="true" />{phone ? 'Free' : 'Complimentary'}</button>}
          {canAct && <PrintLedger reservationId={reservationId} style={toolBtn} phone={phone} onError={setErr} />}
          {canAct && <StatementSend key={reservationId} reservationId={reservationId} onSent={onChanged} />}
        </div>
      </div>
      {wide && <div role="row" style={{ ...cols, padding: '0 16px 6px', fontSize: 11.5, fontWeight: 700, color: ds.gray }}><span role="columnheader">DATE</span><span role="columnheader">ITEM</span><span role="columnheader" style={num}>CHARGE</span><span role="columnheader" style={num}>PAID</span><span role="columnheader" style={num}>BALANCE</span></div>}
      {s.rows.map((x) => line(x, false))}
      {s.ahead.map((x) => line(x, true))}
      {s.rows.length + s.ahead.length === 0 && <div style={{ padding: '10px 16px', borderTop: `1px solid ${ds.border}`, color: ds.gray, fontSize: 14 }}>Nothing on this bill yet.</div>}
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: '12px 16px', borderTop: `2px solid ${ds.dark}`, fontWeight: 800, color: ds.dark }}>
        <span>{end < 0 ? 'Still to pay' : s.ahead.length ? 'Free after all nights' : 'Wallet'}</span><span style={{ color: end < 0 ? OWES : end > 0 ? '#136B3A' : ds.dark }}>{money(Math.abs(end))}</span>
      </div>
      <CautionNote dep={dep} />
    </div>)

  const freeDialog = freeing && <RoomComp reservation={reservation} phone={phone} onClose={() => setFreeing(false)}
    onDone={() => { setFreeing(false); load(); loadFree(); onChanged() }} />
  return children({ summary: <MoneyStrip f={f} status={status} phone={phone} stay={reservation} dep={dep} />, notices, pay, advance, ret, menu, dialog: <>{dialog}{freeDialog}</>, table })
}

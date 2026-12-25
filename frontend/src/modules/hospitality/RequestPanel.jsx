/**
 * frontend/src/modules/hospitality/RequestPanel.jsx
 * SERVICE-BILL-1 - one guest request in a side panel: print its bill on the till printer, and take the money for it.
 * An open request keeps its usual Accept / Done / Decline buttons (Done asks how it was paid). A finished one that is still on the
 * room bill can be paid here; the server never asks for more than the guest owes, so an advance is not charged twice. Money is kobo.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Printer, X } from 'lucide-react'
import Loading from '../../components/Loading'
import { ds } from '../../utils/ds'
import { lab, inp, btnP, btnG, disabled, errBox, naira } from '../inventory/stockUi'
import { getRequestBill, getRequestSlip, payGuestRequest, getPaymentAccounts, hospError, toKobo, toNaira } from '../../services/hospitality.service'
import { autoPrint, autoPrintOn, paperWidth, printSlip, printSlipHtml } from '../invoices/printSlip'
import AutoPrintSwitch from '../invoices/AutoPrintSwitch'
import RequestCard from './RequestCard'
import { HOW } from './requestsLogic'

const tap = { minHeight: 44 }
const money = (k) => naira(toNaira(k))
const METHODS = ['cash', 'pos', 'bank_transfer']
const note = (bg, line, ink) => ({ background: bg, border: `1px solid ${line}`, color: ink, borderRadius: 12, padding: '12px 14px' })

function PayForm({ bill, onPaid, setErr }) {
  const r = bill.request
  const [how, setHow] = useState('')   // PAY-CHOICE-1: no method pre-selected
  const [got, setGot] = useState('')
  const [accts, setAccts] = useState([])
  const [account, setAccount] = useState('')
  const [busy, setBusy] = useState(false)
  const [, redraw] = useState(0)   // the button says whether a receipt prints
  useEffect(() => { getPaymentAccounts(r.property_id, true).then(setAccts).catch(() => setAccts([])) }, [r.property_id])
  const kind = how === 'pos' ? 'pos' : how === 'bank_transfer' ? 'bank' : null
  const name = kind === 'pos' ? 'POS terminal' : 'Bank account'
  const opts = kind ? accts.filter((a) => a.kind === kind) : []
  const acctId = opts.length === 1 ? opts[0].id : (opts.some((a) => a.id === account) ? account : '')
  const amount = got === '' ? bill.due_kobo : toKobo(got)
  const bad = amount <= 0 || amount > bill.due_kobo ? `Enter an amount up to ${money(bill.due_kobo)}.` : !how ? 'Choose how it is paid.' : opts.length && !acctId ? `Choose the ${kind === 'pos' ? 'POS terminal' : 'bank account'}.` : ''
  const pay = async () => {
    setBusy(true); setErr('')
    try {
      const out = await payGuestRequest(r.id, { pay_method: how, received_kobo: amount, payment_account_id: acctId || null })
      autoPrint(out.receipt_id); onPaid(out.receipt_id)
    } catch (e) { setErr(hospError(e)) } finally { setBusy(false) }
  }
  return (
    <div style={{ display: 'grid', gap: 10 }}>
      <div style={{ ...note('#FFF6E5', '#E9C46A', '#5C3D00'), display: 'flex', justifyContent: 'space-between', fontWeight: 800 }}><span>Still to pay</span><span>{money(bill.due_kobo)}</span></div>
      <div style={lab}>How is it paid?</div>
      <div role="group" aria-label="How is it paid?" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}>
        {METHODS.map((m) => <button key={m} type="button" aria-pressed={how === m} style={{ ...btnG, ...tap, justifyContent: 'center', ...(how === m ? { background: ds.mint, borderColor: ds.teal } : {}) }} onClick={() => setHow(m)}>{HOW[m]}</button>)}
      </div>
      {opts.length === 1 && <div style={{ fontSize: 14 }}>{name}: <strong>{opts[0].label}</strong></div>}
      {opts.length > 1 && <div><label style={lab} htmlFor="rp-acct">{name}</label>
        <select id="rp-acct" style={{ ...inp, ...tap }} value={acctId} onChange={(e) => setAccount(e.target.value)}><option value="">Choose</option>{opts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}</select></div>}
      <div><label style={lab} htmlFor="rp-got">Amount received (₦)</label>
        <input id="rp-got" inputMode="decimal" style={{ ...inp, ...tap }} value={got === '' ? String(bill.due_kobo / 100) : got} onChange={(e) => setGot(e.target.value.replace(/[^\d.]/g, ''))} /></div>
      {bad && <div role={how ? 'alert' : 'status'} style={{ color: how ? '#9B2C2C' : ds.gray, fontSize: 14 }}>{bad}</div>}
      <div onChange={() => redraw((n) => n + 1)}><AutoPrintSwitch /></div>
      <button type="button" style={disabled({ ...btnP, ...tap, minHeight: 50, justifyContent: 'center' }, busy || !!bad)} disabled={busy || !!bad} onClick={pay}>
        Take {money(Math.max(0, Math.min(amount, bill.due_kobo)))}{autoPrintOn() ? ' and print receipt' : ''}
      </button>
    </div>
  )
}

export default function RequestPanel({ id, canAct = true, onClose, onChanged }) {
  const [bill, setBill] = useState(null)
  const [err, setErr] = useState('')
  const [receipt, setReceipt] = useState(null)
  const [printing, setPrinting] = useState(false)
  const closeRef = useRef(null)
  const load = useCallback(() => getRequestBill(id).then((b) => { setBill(b) }).catch((e) => setErr(hospError(e))), [id])
  useEffect(() => { load() }, [load])
  useEffect(() => {
    const before = document.activeElement
    closeRef.current?.focus()
    const key = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', key)
    return () => { window.removeEventListener('keydown', key); before?.focus?.() }
  }, [])   // eslint-disable-line react-hooks/exhaustive-deps -- once per opening
  const changed = () => { load(); if (onChanged) onChanged() }
  const print = async () => {
    setPrinting(true); setErr('')
    try { printSlipHtml((await getRequestSlip(id, paperWidth())).html) } catch (e) { setErr(hospError(e)) } finally { setPrinting(false) }
  }
  const r = bill?.request
  const open = r && (r.status === 'waiting' || r.status === 'confirmed')
  return (
    <div onClick={(e) => { if (e.target === e.currentTarget) onClose() }} style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,.45)', zIndex: 1200, display: 'flex', justifyContent: 'flex-end' }}>
      <aside role="dialog" aria-modal="true" aria-label="Request bill" style={{ width: 'min(480px, 100%)', background: '#fff', height: '100%', overflowY: 'auto', padding: 20, boxSizing: 'border-box', display: 'grid', gap: 14, alignContent: 'start', fontFamily: ds.fontDm, color: ds.dark }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 19 }}>{r ? `Room ${r.room} · ${r.title}` : 'Request'}</h2>
            {r && <div style={{ color: ds.gray, fontSize: 14 }}>{r.guest_name}{bill.staff ? ` · ${r.status === 'done' ? 'Done' : 'Handled'} by ${bill.staff}` : ''}</div>}
          </div>
          <button ref={closeRef} type="button" aria-label="Close" style={{ ...btnG, ...tap, width: 44, padding: 0, justifyContent: 'center' }} onClick={onClose}><X size={18} aria-hidden="true" /></button>
        </div>
        {err && <div style={{ ...errBox, marginBottom: 0 }} role="alert">{err}</div>}
        {!bill && !err && <Loading list />}
        {bill && !open && (
          <div style={{ border: `1px solid ${ds.border}`, borderRadius: 12, padding: '4px 14px' }}>
            {(r.lines || []).map((l, i) => <div key={i} style={{ padding: '8px 0', borderBottom: `1px solid ${ds.border}` }}>{l.quantity} × {l.name}</div>)}
            {r.note && <div style={{ padding: '8px 0', color: ds.gray, borderBottom: `1px solid ${ds.border}` }}>Note: {r.note}</div>}
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '10px 0', fontWeight: 800, fontSize: 17 }}><span>{r.status === 'done' ? 'Total' : 'Declined'}</span><span>{r.status === 'done' && bill.total_kobo ? money(bill.total_kobo) : ''}</span></div>
          </div>)}
        {bill && open && <RequestCard r={r} setErr={setErr} onChanged={changed} canAct={canAct} />}
        {bill?.has_bill && <button type="button" style={disabled({ ...btnG, ...tap, justifyContent: 'center', gap: 8 }, printing)} disabled={printing} onClick={print}><Printer size={16} aria-hidden="true" />Print service bill</button>}
        {receipt && <button type="button" style={{ ...btnG, ...tap, justifyContent: 'center', gap: 8 }} onClick={() => printSlip(receipt).catch((e) => setErr(hospError(e)))}><Printer size={16} aria-hidden="true" />Print receipt</button>}
        {bill && r.status === 'done' && bill.has_bill && (
          bill.due_kobo > 0
            ? (canAct ? <PayForm key={bill.due_kobo} bill={bill} setErr={setErr} onPaid={(rid) => { setReceipt(rid); changed() }} />
              : <div style={note('#FFF6E5', '#E9C46A', '#5C3D00')}>Still to pay: {money(bill.due_kobo)}</div>)
            : <div style={note('#E7F6EC', '#A7D7B8', '#14532D')} role="status">
                <strong>{bill.paid_kobo >= bill.total_kobo ? 'Paid' : bill.stay_status === 'checked_out' ? 'Nothing owing on this stay' : "Covered by the guest's advance"}</strong>
                <div style={{ fontSize: 14 }}>Nothing to collect.{bill.credit_kobo > 0 ? ` ${money(bill.credit_kobo)} of the guest's money is still free.` : ''}</div>
              </div>)}
      </aside>
    </div>
  )
}

/**
 * frontend/src/modules/invoices/PaidInto.jsx
 * PAID-INTO-1 — which of the business's bank accounts a transfer arrived in. Nothing is pre-selected: the person
 * recording the payment has to say. Hidden for other ways of paying, and when the business has no accounts saved.
 */
import { useEffect, useState } from 'react'
import { ds } from '../../utils/ds'
import { getInvoiceSettings, setReceiptAccount, apiError } from '../../services/invoices.service'
import { lab, inp, btnG, disabled, todayYmd } from './invoiceUi'

// DATE-PAID-1: a required field that was left empty is outlined, explained, scrolled to and focused.
const missingInp = { ...inp, border: `2px solid ${ds.red}` }
export function drawAttention(id) {
  const el = document.getElementById(id)
  if (!el) return
  el.scrollIntoView({ behavior: 'smooth', block: 'center' })
  el.focus({ preventScroll: true })
}
const Missing = ({ id, text }) => <small id={id} role="alert" style={{ display: 'block', color: ds.red, marginTop: 4 }}>{text}</small>

const daysAgo = (n) => {
  const [y, m, d] = todayYmd().split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d - n)).toISOString().slice(0, 10)
}

/** Date the money was paid. Starts empty: the person recording it has to say. */
export function DatePaid({ id, value, onChange, tried }) {
  const missing = tried && !value
  const quick = { ...btnG, minHeight: 32, padding: '0 10px', fontSize: 12.5 }
  return (
    <div><label style={lab} htmlFor={id}>Date paid</label>
      <input id={id} type="date" style={missing ? missingInp : inp} max={todayYmd()} value={value || ''} required
        aria-invalid={missing} aria-describedby={missing ? `${id}-why` : undefined} onChange={(e) => onChange(e.target.value)} />
      <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
        <button type="button" style={quick} onClick={() => onChange(daysAgo(0))}>Today</button>
        <button type="button" style={quick} onClick={() => onChange(daysAgo(1))}>Yesterday</button>
      </div>
      {missing && <Missing id={`${id}-why`} text="Choose the date the money was paid." />}
    </div>
  )
}

export function useReceivingAccounts() {
  const [list, setList] = useState([])
  useEffect(() => {
    let live = true
    getInvoiceSettings().then((s) => { if (live) setList(s?.receiving_accounts || []) }).catch(() => {})
    return () => { live = false }
  }, [])
  return list
}

const name = (a) => `${a.bank_name} · ${a.account_number}${a.label && a.label !== a.bank_name ? ` (${a.label})` : ''}`

export default function PaidInto({ id, accounts, method, value, onChange, tried }) {
  if (method !== 'bank_transfer' || !accounts.length) return null
  const missing = tried && !value
  return (
    <div><label style={lab} htmlFor={id}>Account paid into</label>
      <select id={id} style={missing ? missingInp : inp} value={value || ''} aria-invalid={missing}
        aria-describedby={missing ? `${id}-why` : undefined} onChange={(e) => onChange(e.target.value)}>
        <option value="">Choose the account</option>
        {accounts.map((a) => <option key={a.id} value={a.id}>{name(a)}</option>)}
      </select>
      {missing && <Missing id={`${id}-why`} text="Choose the account the money was paid into." />}
    </div>
  )
}

/** The account and date on a saved receipt. Managers can fill them in or correct them. */
export function ReceiptAccount({ receipt, accounts, canEdit, onChanged }) {
  const [editing, setEditing] = useState(false)
  const [pick, setPick] = useState('')
  const [day, setDay] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  if (receipt.method !== 'bank_transfer' || (!accounts.length && !receipt.payment_account_label)) return null
  const savedDay = receipt.paid_at ? new Date(receipt.paid_at).toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' }) : ''
  const start = () => {
    const hit = accounts.find((a) => (receipt.payment_account_label || '').endsWith(` · ${a.account_number}`))
    setPick(hit?.id || ''); setDay(savedDay); setErr(''); setEditing(true)
  }
  const changes = { ...(pick ? { bank_account_id: pick } : {}), ...(day && day !== savedDay ? { paid_at: day } : {}) }
  const nothing = !Object.keys(changes).length
  const save = async () => {
    setBusy(true); setErr('')
    try { await setReceiptAccount(receipt.id, changes); setEditing(false); onChanged?.() } catch (e) { setErr(apiError(e)) } finally { setBusy(false) }
  }
  return (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'start', fontSize: 13.5, color: ds.gray }}>
      {!editing && <span style={{ alignSelf: 'center' }}>Paid into: <b style={{ color: ds.dark }}>{receipt.payment_account_label || 'Not recorded'}</b></span>}
      {!editing && canEdit && !receipt.voided_at && accounts.length > 0 && (
        <button type="button" style={{ ...btnG, minHeight: 32, padding: '0 10px', fontSize: 12.5 }} onClick={start}>Edit date or account</button>
      )}
      {editing && (<>
        <DatePaid id={`date-${receipt.id}`} value={day} onChange={setDay} />
        <PaidInto id={`acct-${receipt.id}`} accounts={accounts} method="bank_transfer" value={pick} onChange={setPick} />
        <button type="button" style={{ ...disabled(btnG, nothing || busy), alignSelf: 'center' }} disabled={nothing || busy} onClick={save}>{busy ? 'Saving…' : 'Save changes'}</button>
        <button type="button" style={{ ...btnG, alignSelf: 'center' }} onClick={() => { setEditing(false); setErr('') }}>Cancel</button>
      </>)}
      {err && <span role="alert" style={{ color: ds.red }}>{err}</span>}
    </div>
  )
}

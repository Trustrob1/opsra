/**
 * frontend/src/modules/invoices/PaidInto.jsx
 * PAID-INTO-1 — which of the business's bank accounts a transfer arrived in. Nothing is pre-selected: the person
 * recording the payment has to say. Hidden for other ways of paying, and when the business has no accounts saved.
 */
import { useEffect, useState } from 'react'
import { ds } from '../../utils/ds'
import { getInvoiceSettings, setReceiptAccount, apiError } from '../../services/invoices.service'
import { lab, inp, btnG, disabled } from './invoiceUi'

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

export default function PaidInto({ id, accounts, method, value, onChange }) {
  if (method !== 'bank_transfer' || !accounts.length) return null
  return (
    <div><label style={lab} htmlFor={id}>Account paid into</label>
      <select id={id} style={inp} value={value || ''} onChange={(e) => onChange(e.target.value)}>
        <option value="">Choose the account</option>
        {accounts.map((a) => <option key={a.id} value={a.id}>{name(a)}</option>)}
      </select></div>
  )
}

/** The account on a saved receipt. Managers can fill it in or correct it. */
export function ReceiptAccount({ receipt, accounts, canEdit, onChanged }) {
  const [editing, setEditing] = useState(false)
  const [pick, setPick] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  if (receipt.method !== 'bank_transfer' || (!accounts.length && !receipt.payment_account_label)) return null
  const save = async () => {
    setBusy(true); setErr('')
    try { await setReceiptAccount(receipt.id, pick); setEditing(false); onChanged?.() } catch (e) { setErr(apiError(e)) } finally { setBusy(false) }
  }
  return (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'end', fontSize: 13.5, color: ds.gray }}>
      {!editing && <span style={{ alignSelf: 'center' }}>Paid into: <b style={{ color: ds.dark }}>{receipt.payment_account_label || 'Not recorded'}</b></span>}
      {!editing && canEdit && !receipt.voided_at && accounts.length > 0 && (
        <button type="button" style={{ ...btnG, minHeight: 32, padding: '0 10px', fontSize: 12.5 }} onClick={() => setEditing(true)}>{receipt.payment_account_label ? 'Change account' : 'Set account'}</button>
      )}
      {editing && (<>
        <PaidInto id={`acct-${receipt.id}`} accounts={accounts} method="bank_transfer" value={pick} onChange={setPick} />
        <button type="button" style={disabled(btnG, !pick || busy)} disabled={!pick || busy} onClick={save}>{busy ? 'Saving…' : 'Save account'}</button>
        <button type="button" style={btnG} onClick={() => { setEditing(false); setErr('') }}>Cancel</button>
      </>)}
      {err && <span role="alert" style={{ color: ds.red }}>{err}</span>}
    </div>
  )
}

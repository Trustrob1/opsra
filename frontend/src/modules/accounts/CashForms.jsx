/** ACCOUNTS-2 — petty cash: top up the box, count it, take cash to the bank. */
import { useState } from 'react'
import { Check, Landmark, Wallet } from 'lucide-react'
import { ds } from '../../utils/ds'
import { inp, btnP, btnG, disabled, lab } from '../invoices/invoiceUi'
import { expError } from '../../services/expenses.service'
import { topUpBox, countBox, recordDeposit } from '../../services/accounts.service'
import { Panel, Field, ErrorBox, Note, Choices, PhotoPick, OWED } from './accountsUi'
import { money, cleanAmount, withCommas } from './accountsMoney'

function useSave(onSaved) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const save = (call, text) => {
    setBusy(true); setErr('')
    call.then(() => onSaved(text)).catch((e) => { setErr(expError(e)); setBusy(false) })
  }
  return { busy, err, setErr, save }
}

const footer = (onClose, off, onSave, label) => (
  <>
    <button type="button" style={btnG} onClick={onClose}>Cancel</button>
    <button type="button" style={{ ...disabled(btnP, off), flex: 1 }} disabled={off} onClick={onSave}><Check size={16} />{label}</button>
  </>
)
const Money = ({ label, value, onChange }) => (
  <Field label={label}><input autoFocus inputMode="decimal" style={{ ...inp, minHeight: 52, fontSize: 22, fontWeight: 800 }} placeholder="0" value={withCommas(value)} onChange={(e) => onChange(cleanAmount(e.target.value))} /></Field>
)
const two = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12 }

export function TopUpForm({ setup, balance, isMobile, onClose, onSaved }) {
  const [f, setF] = useState({ amount: '', source: '', entry_on: setup.today, note: '' })
  const { busy, err, save } = useSave(onSaved)
  const sources = [...(setup.settings.till_cash_on ? [{ key: 'till_cash', label: 'Till cash' }] : []), { key: 'bank', label: 'Bank withdrawal' }, { key: 'owner', label: 'Owner' }]
  const amount = Number(f.amount || 0)
  const off = busy || !amount || !f.source
  return (
    <Panel title="Top up the box" isMobile={isMobile} onClose={onClose} footer={footer(onClose, off,
      () => save(topUpBox({ amount: f.amount, source: f.source, entry_on: f.entry_on, note: f.note.trim() || undefined }), `${money(amount)} added to the box.`), busy ? 'Saving…' : 'Add to box')}>
      <ErrorBox>{err}</ErrorBox>
      <Money label="Amount (₦)" value={f.amount} onChange={(v) => setF({ ...f, amount: v })} />
      <Choices label="Where is the money from?" options={sources} value={f.source} onChange={(v) => setF({ ...f, source: v })} />
      <Field label="Date"><input type="date" style={inp} max={setup.today} value={f.entry_on} onChange={(e) => e.target.value && setF({ ...f, entry_on: e.target.value })} /></Field>
      <Field label="Note (optional)"><input style={inp} maxLength={300} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
      {amount > 0 && <Note icon={Wallet}>Box goes from {money(balance)} to {money(balance + amount)}.{f.source === 'till_cash' ? ' Till cash comes off the expected cash at day close.' : ''}</Note>}
    </Panel>
  )
}

export function CountForm({ balance, counted: countedBefore, isMobile, onClose, onSaved }) {
  const [counted, setCounted] = useState('')
  const [reason, setReason] = useState('')
  const { busy, err, save } = useSave(onSaved)
  const diff = counted === '' ? 0 : Math.round((Number(counted) - balance) * 100) / 100
  const needReason = diff !== 0 && countedBefore
  const off = busy || counted === '' || (needReason && !reason.trim())
  return (
    <Panel title="Count the box" isMobile={isMobile} onClose={onClose} footer={footer(onClose, off,
      () => save(countBox({ counted, expected: balance, reason: reason.trim() || undefined }), 'Count saved.'), busy ? 'Saving…' : 'Save count')}>
      <ErrorBox>{err}</ErrorBox>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 10 }}>
        <span style={{ ...lab, marginBottom: 0 }}>Should be in the box</span><span style={{ fontSize: 22, fontWeight: 800 }}>{money(balance)}</span>
      </div>
      <Money label="What did you count? (₦)" value={counted} onChange={setCounted} />
      {countedBefore && diff !== 0 && (
        <>
          <div style={{ display: 'flex', justifyContent: 'space-between', background: diff < 0 ? '#FDECEC' : '#FFF8EC', borderRadius: 10, padding: '10px 12px', fontWeight: 800, color: diff < 0 ? OWED : '#7A4A00' }}>
            <span>{diff < 0 ? 'Short by' : 'Over by'}</span><span>{money(Math.abs(diff))}</span>
          </div>
          <Field label="Why is it different?"><input style={inp} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        </>
      )}
      <div style={{ fontSize: 12.5, color: ds.gray }}>
        {countedBefore ? 'The count is saved with your name. The box then starts again from what you counted.' : 'This is the first count, so it becomes the opening amount of the box.'}
      </div>
    </Panel>
  )
}

export function DepositForm({ setup, isMobile, onClose, onSaved }) {
  const { settings, staff } = setup
  const sources = [...(settings.till_cash_on ? [{ key: 'till_cash', label: 'Till cash' }] : []), ...(settings.petty_cash_on ? [{ key: 'petty_cash', label: 'Petty cash box' }] : [])]
  const accounts = settings.bank_accounts
  const [f, setF] = useState({ amount: '', source: sources[0]?.key || '', account_name: accounts.length === 1 ? accounts[0] : '', entry_on: setup.today, taken_by: setup.me.id || '', slip: '' })
  const [uploading, setUploading] = useState(false)
  const { busy, err, setErr, save } = useSave(onSaved)
  const amount = Number(f.amount || 0)
  const off = busy || uploading || !amount || !f.source || !f.account_name
  return (
    <Panel title="Take cash to the bank" isMobile={isMobile} onClose={onClose} footer={footer(onClose, off,
      () => save(recordDeposit({ amount: f.amount, source: f.source, account_name: f.account_name, entry_on: f.entry_on, taken_by: f.taken_by || undefined, slip_path: f.slip || undefined }), `Deposit of ${money(amount)} recorded.`), busy ? 'Saving…' : 'Record deposit')}>
      <ErrorBox>{err}</ErrorBox>
      {accounts.length === 0 && <Note icon={Landmark}>Add your bank accounts first, under Settings. A name is enough.</Note>}
      {sources.length === 0 && <Note icon={Wallet}>Till cash and the petty cash box are both switched off in Settings.</Note>}
      <Money label="Amount (₦)" value={f.amount} onChange={(v) => setF({ ...f, amount: v })} />
      <Choices label="Taken from" options={sources} value={f.source} onChange={(v) => setF({ ...f, source: v })} />
      <Field label="Paid into">
        <select style={inp} value={f.account_name} onChange={(e) => setF({ ...f, account_name: e.target.value })}>
          <option value="">Choose</option>{accounts.map((a) => <option key={a} value={a}>{a}</option>)}
        </select>
      </Field>
      <div style={two}>
        <Field label="Date"><input type="date" style={inp} max={setup.today} value={f.entry_on} onChange={(e) => e.target.value && setF({ ...f, entry_on: e.target.value })} /></Field>
        <Field label="Taken by">
          <select style={inp} value={f.taken_by} onChange={(e) => setF({ ...f, taken_by: e.target.value })}>
            {staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </Field>
      </div>
      <PhotoPick label="Add deposit slip photo" onChange={(path) => setF((x) => ({ ...x, slip: path }))} onBusy={setUploading} onError={setErr} />
      <Note icon={Landmark}>This only moves money. It is not counted as spending.</Note>
    </Panel>
  )
}

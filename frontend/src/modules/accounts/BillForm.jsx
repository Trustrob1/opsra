/**
 * ACCOUNTS-2 — Record a supplier bill: a side panel (full screen on a phone). Used from Accounts > Bills and from a
 * purchase order, which fills in the supplier, order and amount received.
 */
import { useEffect, useState } from 'react'
import { Check, Clock, ReceiptText } from 'lucide-react'
import { inp, btnP, btnG, disabled, lab } from '../invoices/invoiceUi'
import { getExpenseSetup, expError, expCode } from '../../services/expenses.service'
import { createBill, getBillOptions } from '../../services/accounts.service'
import { Panel, Field, ErrorBox, Note, Choices, PhotoPick } from './accountsUi'
import { money, cleanAmount, withCommas, shortDay, addDays } from './accountsMoney'

const DUE = [3, 7, 14, 30]
const NEW = '__new'

export default function BillForm({ setup: given, isMobile, prefill, onClose, onSaved }) {
  const [setup, setSetup] = useState(given || null)
  const [opts, setOpts] = useState(null)
  const [f, setF] = useState(() => ({
    supplier_id: prefill?.supplier_id || '', new_supplier_name: '', po_id: prefill?.po_id || '',
    amount: prefill?.amount ? String(Math.round(prefill.amount * 100) / 100) : '', bill_number: '', bill_date: given?.today || '',
    due: '', due_date: '', what: prefill?.po_id ? 'stock' : '', department: '', note: '', photo: '',
  }))
  const [uploading, setUploading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [dup, setDup] = useState('')
  const patch = (p) => { setF((x) => ({ ...x, ...p })); setDup('') }
  const val = (k) => (e) => patch({ [k]: e.target.value })

  useEffect(() => {
    getBillOptions().then(setOpts).catch((e) => setErr(expError(e, 'Could not load suppliers. Please try again.')))
    if (!given) getExpenseSetup().then((s) => { setSetup(s); setF((x) => ({ ...x, bill_date: x.bill_date || s.today })) }).catch((e) => setErr(expError(e)))
  }, [given])

  const settings = setup?.settings
  const live = (setup?.categories || []).filter((c) => c.is_active)
  const departments = setup?.departments || []
  const amount = Number(f.amount || 0)
  const needsApproval = !!settings && settings.approval_on && settings.bill_approval_on && amount > settings.approval_above
  const dueDate = f.due === 'pick' ? f.due_date : f.due !== '' && f.bill_date ? addDays(f.bill_date, Number(f.due)) : ''
  const stock = f.what === 'stock'
  const missing = !(f.po_id || (f.supplier_id && f.supplier_id !== NEW) || f.new_supplier_name.trim()) ? 'Choose the supplier.'
    : !amount ? 'Enter the amount.' : !f.what ? 'Say what the bill is for.' : !f.department && stock ? 'Choose a department.'
    : dueDate && dueDate < f.bill_date ? 'The due date is before the bill date.' : ''
  const orders = (opts?.orders || []).filter((o) => !f.supplier_id || f.supplier_id === NEW || o.supplier_id === f.supplier_id)

  const pickOrder = (e) => {
    const o = (opts?.orders || []).find((x) => x.id === e.target.value)
    patch({ po_id: e.target.value, ...(o ? { supplier_id: o.supplier_id, new_supplier_name: '', what: f.what || 'stock' } : {}) })
  }
  const pickWhat = (e) => { const c = live.find((x) => x.id === e.target.value); patch({ what: e.target.value, department: c?.department || f.department }) }

  const save = () => {
    setBusy(true); setErr('')
    const fresh = !f.po_id && f.supplier_id === NEW
    createBill({
      supplier_id: fresh || !f.supplier_id ? undefined : f.supplier_id, new_supplier_name: fresh ? f.new_supplier_name.trim() : undefined,
      po_id: f.po_id || undefined, amount: f.amount, bill_number: f.bill_number.trim() || undefined, bill_date: f.bill_date || undefined,
      due_date: dueDate || undefined, is_stock: stock, category_id: stock ? undefined : f.what, department: f.department || undefined,
      note: f.note.trim() || undefined, photo_path: f.photo || undefined, confirm_duplicate: !!dup,
    }).then(onSaved).catch((x) => {
      if (expCode(x) === 'DUPLICATE') setDup(expError(x))
      else setErr(expError(x))
      setBusy(false)
    })
  }

  const off = busy || uploading || !opts || !setup || !!missing
  const two = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12 }

  return (
    <Panel title="Record a bill" onClose={onClose} isMobile={isMobile} footer={
      <>
        <button type="button" style={btnG} onClick={onClose}>Cancel</button>
        <button type="button" style={{ ...disabled(btnP, off), flex: 1 }} disabled={off} onClick={save}>
          <Check size={16} />{busy ? 'Saving…' : dup ? 'Save it anyway' : needsApproval ? 'Send for approval' : 'Save bill'}
        </button>
      </>
    }>
      <ErrorBox>{err}</ErrorBox>
      {dup && <Note icon={Clock}>{dup} If this is a different bill, save it anyway.</Note>}
      <Field label="Supplier">
        <select style={inp} value={f.supplier_id} onChange={(e) => patch({ supplier_id: e.target.value, po_id: '' })}>
          <option value="">Choose</option>
          {(opts?.suppliers || []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          <option value={NEW}>New supplier…</option>
        </select>
      </Field>
      {f.supplier_id === NEW && <Field label="New supplier name"><input autoFocus style={inp} maxLength={120} value={f.new_supplier_name} onChange={val('new_supplier_name')} /></Field>}
      {orders.length > 0 && f.supplier_id !== NEW && (
        <Field label="Purchase order (optional)">
          <select style={inp} value={f.po_id} onChange={pickOrder}>
            <option value="">Not for an order</option>
            {orders.map((o) => <option key={o.id} value={o.id}>{o.number} · {o.supplier_name}</option>)}
          </select>
        </Field>
      )}
      <Field label="Amount (₦)">
        <input inputMode="decimal" style={{ ...inp, minHeight: 52, fontSize: 22, fontWeight: 800 }} placeholder="0" value={withCommas(f.amount)} onChange={(e) => patch({ amount: cleanAmount(e.target.value) })} />
      </Field>
      <div style={two}>
        <Field label="Their invoice number"><input style={inp} maxLength={60} value={f.bill_number} onChange={val('bill_number')} /></Field>
        <Field label="Bill date"><input type="date" style={inp} max={setup?.today} value={f.bill_date} onChange={(e) => e.target.value && patch({ bill_date: e.target.value })} /></Field>
      </div>
      <Choices label={dueDate ? `Due ${shortDay(dueDate)}` : 'Due'} value={f.due} onChange={(v) => patch({ due: v === f.due ? '' : v })}
        options={[...DUE.map((n) => ({ key: n, label: `${n} days` })), { key: 'pick', label: 'Pick date' }]} />
      {f.due === 'pick' && <Field label="Due date"><input type="date" style={inp} min={f.bill_date} value={f.due_date} onChange={val('due_date')} /></Field>}
      <div style={two}>
        <Field label="What is it for?">
          <select style={inp} value={f.what} onChange={pickWhat}>
            <option value="">Choose</option><option value="stock">Stock purchase (kitchen, bar, shop)</option>
            {live.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>
        <Field label="Department">
          <select style={inp} value={f.department} onChange={val('department')}>
            <option value="">Choose</option>{departments.map((x) => <option key={x} value={x}>{x}</option>)}
          </select>
        </Field>
      </div>
      <PhotoPick label="Add photo of the invoice" onChange={(path) => patch({ photo: path })} onBusy={setUploading} onError={setErr} />
      <Field label="Note (optional)"><input style={inp} maxLength={500} value={f.note} onChange={val('note')} /></Field>
      {stock && <Note icon={ReceiptText}>A stock purchase is not counted as an expense. It counts as a cost when the stock is used or sold.</Note>}
      {needsApproval && <Note icon={Clock}>Above {money(settings.approval_above)}, so {settings.approver === 'owner' ? 'the owner' : 'the owner or manager'} must approve it before it is paid.</Note>}
      {missing && amount > 0 && <div style={{ ...lab, textTransform: 'none', letterSpacing: 0, fontSize: 13, marginBottom: 0 }}>{missing}</div>}
    </Panel>
  )
}

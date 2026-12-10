/** ACCOUNTS-1 — Record expense: a side panel (full screen on a phone). */
import { useEffect, useState } from 'react'
import { Camera, Check, Clock, X } from 'lucide-react'
import { ds } from '../../utils/ds'
import { inp, btnP, btnG, disabled, lab } from '../invoices/invoiceUi'
import { useRegions } from '../invoices/useRegions'
import { createExpense, uploadReceipt, expError, expCode } from '../../services/expenses.service'
import { Panel, Field, ErrorBox, Note, Choices } from './accountsUi'
import { money, cleanAmount, withCommas } from './accountsMoney'

export default function ExpenseForm({ setup, isMobile, onClose, onSaved }) {
  const { settings, categories, departments } = setup
  const regions = useRegions()
  const live = categories.filter((c) => c.is_active)
  const [f, setF] = useState({ amount: '', description: '', category_id: '', department: '', paid_to: '', spent_on: setup.today, paid_from: '', note: '', region: '' })
  const [photo, setPhoto] = useState(null)        // { path, preview }
  const [uploading, setUploading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [dup, setDup] = useState('')
  const set = (k) => (v) => { setF((x) => ({ ...x, [k]: v })); setDup('') }
  const val = (k) => (e) => set(k)(e.target.value)
  useEffect(() => () => { if (photo?.preview) URL.revokeObjectURL(photo.preview) }, [photo])

  const amount = Number(f.amount || 0)
  const needsApproval = settings.approval_on && amount > settings.approval_above
  const needsPhoto = settings.receipt_required_on && amount > settings.receipt_above && !photo
  const missing = !amount ? 'Enter the amount.' : !f.description.trim() ? 'Say what it was for.' : !f.category_id ? 'Choose a category.'
    : regions.length > 0 && f.paid_from === 'till_cash' && !f.region ? 'Choose the region of the till.'
    : needsPhoto ? `Add the receipt photo. It is needed above ${money(settings.receipt_above)}.` : ''

  const pick = (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setUploading(true); setErr('')
    uploadReceipt(file).then((r) => setPhoto({ path: r.path, preview: URL.createObjectURL(file) }))
      .catch((x) => setErr(expError(x, 'Could not save the photo. Please try again.'))).finally(() => setUploading(false))
  }

  const save = (confirmDuplicate) => {
    setBusy(true); setErr('')
    createExpense({
      amount: f.amount, description: f.description.trim(), category_id: f.category_id, department: f.department || undefined,
      paid_to: f.paid_to.trim() || undefined, spent_on: f.spent_on, paid_from: f.paid_from || undefined, note: f.note.trim() || undefined,
      receipt_path: photo?.path, region: f.region || undefined, confirm_duplicate: confirmDuplicate,
    }).then(onSaved).catch((x) => {
      if (expCode(x) === 'DUPLICATE') setDup(expError(x))
      else setErr(expError(x))
      setBusy(false)
    })
  }

  const options = [...setup.paid_from, { key: '', label: 'Not paid yet' }]
  const two = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12 }

  return (
    <Panel title="Record expense" onClose={onClose} isMobile={isMobile} footer={
      <>
        <button type="button" style={btnG} onClick={onClose}>Cancel</button>
        <button type="button" style={{ ...disabled(btnP, busy || uploading || !!missing), flex: 1 }} disabled={busy || uploading || !!missing} onClick={() => save(!!dup)}>
          <Check size={16} />{busy ? 'Saving…' : dup ? 'Save it anyway' : needsApproval ? 'Send for approval' : 'Save expense'}
        </button>
      </>
    }>
      <ErrorBox>{err}</ErrorBox>
      {dup && <Note icon={Clock}>{dup} If this is a different payment, save it anyway.</Note>}
      <Field label="Amount (₦)">
        <input autoFocus inputMode="decimal" style={{ ...inp, minHeight: 52, fontSize: 22, fontWeight: 800 }} placeholder="0" value={withCommas(f.amount)}
          onChange={(e) => set('amount')(cleanAmount(e.target.value))} />
      </Field>
      <Field label="What was it for?"><input style={inp} maxLength={200} value={f.description} onChange={val('description')} /></Field>
      <div style={two}>
        <Field label="Category">
          <select style={inp} value={f.category_id} onChange={(e) => { const c = live.find((x) => x.id === e.target.value); setF((x) => ({ ...x, category_id: e.target.value, department: c?.department || '' })); setDup('') }}>
            <option value="">Choose</option>{live.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>
        <Field label="Department">
          <select style={inp} value={f.department} onChange={val('department')}>
            <option value="">Choose</option>{departments.map((x) => <option key={x} value={x}>{x}</option>)}
          </select>
        </Field>
        <Field label="Paid to"><input style={inp} maxLength={120} value={f.paid_to} onChange={val('paid_to')} /></Field>
        <Field label="Date"><input type="date" style={inp} max={setup.today} value={f.spent_on} onChange={(e) => e.target.value && set('spent_on')(e.target.value)} /></Field>
        {regions.length > 0 && (
          <Field label="Region">
            <select style={inp} value={f.region} onChange={val('region')}><option value="">Not set</option>{regions.map((r) => <option key={r} value={r}>{r}</option>)}</select>
          </Field>
        )}
      </div>
      <Choices label="Paid from" options={options} value={f.paid_from} onChange={set('paid_from')} />
      {photo ? (
        <div style={{ position: 'relative', flex: 'none' }}>
          <img src={photo.preview} alt="Receipt" style={{ width: '100%', maxHeight: 180, objectFit: 'contain', borderRadius: 10, border: `1px solid ${ds.border}`, background: ds.light }} />
          <button type="button" aria-label="Remove photo" onClick={() => setPhoto(null)} style={{ ...btnG, position: 'absolute', top: 8, right: 8, minHeight: 36, padding: '0 8px' }}><X size={16} /></button>
        </div>
      ) : (
        <label style={{ minHeight: 64, flex: 'none', border: '1.5px dashed #B9C2D0', borderRadius: 10, background: '#FAFBFC', fontSize: 14, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, cursor: 'pointer' }}>
          <Camera size={18} color={ds.teal} />{uploading ? 'Saving the photo…' : 'Add receipt photo'}
          <input type="file" accept="image/jpeg,image/png,image/webp" onChange={pick} disabled={uploading} style={{ position: 'absolute', width: 1, height: 1, opacity: 0 }} />
        </label>
      )}
      <Field label="Note (optional)"><input style={inp} maxLength={500} value={f.note} onChange={val('note')} /></Field>
      {needsApproval && <Note icon={Clock}>Above {money(settings.approval_above)}, so {settings.approver === 'owner' ? 'the owner' : 'the owner or manager'} must approve it first.</Note>}
      {missing && amount > 0 && <div style={{ ...lab, textTransform: 'none', letterSpacing: 0, fontSize: 13, marginBottom: 0 }}>{missing}</div>}
    </Panel>
  )
}

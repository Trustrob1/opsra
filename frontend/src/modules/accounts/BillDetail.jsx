/** ACCOUNTS-2 — one supplier bill: approve or reject, record a payment (in full or part), cancel. */
import Loading from '../../components/Loading'
import { useCallback, useEffect, useState } from 'react'
import { Check, ReceiptText, X } from 'lucide-react'
import { ds } from '../../utils/ds'
import { inp, btnP, btnG, disabled, lab } from '../invoices/invoiceUi'
import { expError } from '../../services/expenses.service'
import { getBill, approveBill, rejectBill, payBill, cancelBill, cancelBillPayment } from '../../services/accounts.service'
import { useRegions } from '../invoices/useRegions'
import { Panel, Field, ErrorBox, Choices, Pill, OWED } from './accountsUi'
import { money, shortDay, cleanAmount, withCommas } from './accountsMoney'

const Row = ({ k, v, color }) => (
  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '7px 0', borderBottom: '1px solid #EEF0F4', fontSize: 14 }}>
    <span style={{ color: ds.gray }}>{k}</span><span style={{ textAlign: 'right', fontWeight: 600, color: color || ds.dark }}>{v}</span>
  </div>
)

export default function BillDetail({ id, setup, isMobile, onClose, onChanged }) {
  const [b, setB] = useState(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [ask, setAsk] = useState(null)          // { kind: 'reject'|'cancel'|'payment', paymentId }
  const [reason, setReason] = useState('')
  const regions = useRegions()
  const [p, setP] = useState({ amount: '', paid_from: '', paid_on: setup.today, note: '', region: '' })

  const show = useCallback((x) => { setB(x); setP((v) => ({ ...v, amount: x.owed ? String(x.owed) : '', paid_from: '', note: '', region: '' })) }, [])
  useEffect(() => { getBill(id).then(show).catch((e) => setErr(expError(e, 'Could not open the bill.'))) }, [id, show])

  const run = (call) => {
    setBusy(true); setErr('')
    call.then((x) => { show(x); setAsk(null); setReason(''); onChanged() }).catch((e) => setErr(expError(e))).finally(() => setBusy(false))
  }
  const confirm = () => run(ask.kind === 'reject' ? rejectBill(b.id, reason) : ask.kind === 'cancel' ? cancelBill(b.id, reason) : cancelBillPayment(ask.paymentId, reason))

  const amount = Number(p.amount || 0)
  const needsRegion = regions.length > 0 && p.paid_from === 'till_cash'
  const payOff = busy || !amount || amount > (b?.owed || 0) || !p.paid_from || (needsRegion && !p.region)
  const title = b ? [b.supplier_name, b.bill_number].filter(Boolean).join(' · ') : 'Supplier bill'

  return (
    <Panel title={title} onClose={onClose} isMobile={isMobile} footer={
      <>
        <button type="button" style={btnG} onClick={onClose}>Close</button>
        {b?.can.cancel && <button type="button" style={{ ...btnG, color: ds.red, borderColor: '#F5C2C2' }} onClick={() => { setAsk({ kind: 'cancel' }); setReason('') }}>Cancel bill</button>}
        {b?.can.approve && <button type="button" style={btnG} disabled={busy} onClick={() => { setAsk({ kind: 'reject' }); setReason('') }}><X size={16} />Reject</button>}
        {b?.can.approve && <button type="button" style={{ ...disabled(btnP, busy), flex: 1 }} disabled={busy} onClick={() => run(approveBill(b.id))}><Check size={16} />Approve</button>}
        {b?.can.pay && <button type="button" style={{ ...disabled(btnP, payOff), flex: 1 }} disabled={payOff}
          onClick={() => run(payBill(b.id, { amount: p.amount, paid_from: p.paid_from, paid_on: p.paid_on, note: p.note.trim() || undefined, region: needsRegion ? p.region : undefined }))}>
          <Check size={16} />{busy ? 'Saving…' : 'Record payment'}</button>}
      </>
    }>
      <ErrorBox>{err}</ErrorBox>
      {!b && !err && <div style={{ color: ds.gray }}><Loading icon="bill" text="Getting this bill…" /></div>}
      {b && (
        <>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 10 }}>
            <div>
              <div style={{ ...lab, marginBottom: 0 }}>{b.owed > 0 ? 'Still owed' : 'Bill amount'}</div>
              <div style={{ fontSize: 28, fontWeight: 800, color: b.owed > 0 ? OWED : ds.dark }}>{money(b.owed > 0 ? b.owed : b.amount)}</div>
              {b.owed > 0 && b.owed < b.amount && <div style={{ fontSize: 12.5, color: ds.gray }}>of {money(b.amount)}</div>}
            </div>
            <Pill state={b.state} />
          </div>

          {ask && (
            <div style={{ border: '1.5px solid #F5C2C2', background: '#FFF8F8', borderRadius: 10, padding: 12, display: 'grid', gap: 8 }}>
              <Field label={ask.kind === 'reject' ? 'Why are you rejecting it?' : 'Why are you cancelling it?'}>
                <input autoFocus style={inp} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
              </Field>
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" style={btnG} onClick={() => setAsk(null)}>Keep it</button>
                <button type="button" style={{ ...disabled(btnP, busy || !reason.trim()), background: ds.red, flex: 1 }} disabled={busy || !reason.trim()} onClick={confirm}>
                  {ask.kind === 'reject' ? 'Reject bill' : ask.kind === 'cancel' ? 'Cancel bill' : 'Cancel payment'}</button>
              </div>
            </div>
          )}

          <div>
            {b.due_date && <Row k="Due" v={`${shortDay(b.due_date)}${b.days_late ? ` · ${b.days_late} day${b.days_late === 1 ? '' : 's'} late` : ''}`} color={b.days_late ? OWED : undefined} />}
            <Row k="Bill date" v={shortDay(b.bill_date)} />
            <Row k="What for" v={[b.what_for, b.department].filter(Boolean).join(' · ')} />
            {b.po_number && <Row k="Purchase order" v={b.po_number} />}
            {b.note && <Row k="Note" v={b.note} />}
            {b.steps.map((s) => <Row key={s.what} k={s.what} v={[s.by, s.at && shortDay(s.at), s.reason && `“${s.reason}”`].filter(Boolean).join(' · ')} />)}
          </div>

          {b.photo_url
            ? <a href={b.photo_url} target="_blank" rel="noopener noreferrer" style={{ ...btnG, textDecoration: 'none', justifyContent: 'center' }}><ReceiptText size={16} />See the invoice photo</a>
            : <div style={{ fontSize: 13, color: ds.gray }}>No invoice photo.</div>}

          {b.payments.map((x) => (
            <div key={x.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, padding: '8px 12px', border: `1px solid ${ds.border}`, borderRadius: 10, fontSize: 13.5, opacity: x.cancelled ? 0.55 : 1 }}>
              <span style={{ minWidth: 0 }}><b>{shortDay(x.paid_on)}</b> <span style={{ color: ds.gray }}>{[x.paid_from_label, x.by, x.note].filter(Boolean).join(' · ')}{x.cancelled ? ` · cancelled: ${x.cancel_reason}` : ''}</span></span>
              <span style={{ display: 'flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' }}>
                <b style={{ textDecoration: x.cancelled ? 'line-through' : 'none' }}>{money(x.amount)}</b>
                {x.can_cancel && <button type="button" aria-label={`Cancel payment of ${money(x.amount)}`} title="Cancel this payment" onClick={() => { setAsk({ kind: 'payment', paymentId: x.id }); setReason('') }} style={{ ...btnG, minHeight: 30, padding: '0 6px' }}><X size={14} /></button>}
              </span>
            </div>
          ))}

          {b.can.own_waiting && <div style={{ fontSize: 13, color: ds.gray }}>You recorded this bill, so someone else must approve it.</div>}
          {b.state === 'waiting' && !b.can.approve && !b.can.own_waiting && <div style={{ fontSize: 13, color: ds.gray }}>It must be approved before it is paid.</div>}

          {b.can.pay && (
            <div style={{ borderTop: `1px solid ${ds.border}`, paddingTop: 12, display: 'flex', flexDirection: 'column', gap: 12 }}>
              <b style={{ fontSize: 15 }}>Record a payment</b>
              <Field label="Amount paid (₦)">
                <input inputMode="decimal" style={{ ...inp, minHeight: 52, fontSize: 22, fontWeight: 800 }} value={withCommas(p.amount)} onChange={(e) => setP({ ...p, amount: cleanAmount(e.target.value) })} />
              </Field>
              <div style={{ fontSize: 12.5, color: amount > b.owed ? OWED : ds.gray, marginTop: -8 }}>{amount > b.owed ? `Only ${money(b.owed)} is still owed.` : 'Type less for a part payment.'}</div>
              <Choices label="Paid from" options={setup.paid_from} value={p.paid_from} onChange={(v) => setP({ ...p, paid_from: v, region: '' })} />
              {needsRegion && (
                <Field label="Region of the till">
                  <select style={inp} value={p.region} onChange={(e) => setP({ ...p, region: e.target.value })}><option value="">Choose</option>{regions.map((r) => <option key={r} value={r}>{r}</option>)}</select>
                </Field>
              )}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12 }}>
                <Field label="Date"><input type="date" style={inp} max={setup.today} value={p.paid_on} onChange={(e) => e.target.value && setP({ ...p, paid_on: e.target.value })} /></Field>
                <Field label="Note (optional)"><input style={inp} maxLength={300} placeholder="Reference" value={p.note} onChange={(e) => setP({ ...p, note: e.target.value })} /></Field>
              </div>
              <div style={{ fontSize: 12.5, color: ds.gray }}>Opsra does not send money. Pay the supplier first, then record it.</div>
            </div>
          )}
        </>
      )}
    </Panel>
  )
}

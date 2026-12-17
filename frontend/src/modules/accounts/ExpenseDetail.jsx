/** ACCOUNTS-1 — one expense: details, receipt, history, and approve / reject / mark paid / cancel. */
import Loading from '../../components/Loading'
import { useEffect, useRef, useState } from 'react'
import { Ban, Check, Clock, X } from 'lucide-react'
import { ds } from '../../utils/ds'
import { inp, btnP, btnG, btnDanger, disabled } from '../invoices/invoiceUi'
import { getExpense, approveExpense, rejectExpense, payExpense, cancelExpense, expError } from '../../services/expenses.service'
import { Panel, Field, ErrorBox, Note, Choices, Pill, OWED } from './accountsUi'
import { money, shortDay } from './accountsMoney'

const when = (at, today) => {
  if (!at) return ''
  const d = new Date(at)
  if (Number.isNaN(d.getTime())) return ''
  const day = d.toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' })
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Lagos' })
  return `${day === today ? 'today' : shortDay(day)}, ${time}`
}

const Row = ({ k, v, color }) => (
  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16, padding: '7px 0', borderBottom: '1px solid #EEF0F4', fontSize: 14 }}>
    <span style={{ color: ds.gray }}>{k}</span><span style={{ fontWeight: 700, color: color || ds.dark, textAlign: 'right', overflowWrap: 'anywhere' }}>{v}</span>
  </div>
)

const Step = ({ done, bad, children }) => (
  <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start', fontSize: 13.5 }}>
    <span style={{ width: 20, height: 20, borderRadius: 999, flex: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', background: bad ? '#FDECEC' : done ? '#E8F8EE' : '#FFF3E0', color: bad ? '#B42318' : done ? '#136C33' : '#9A4D00' }}>
      {bad ? <X size={12} /> : done ? <Check size={12} /> : <Clock size={12} />}
    </span>
    <span>{children}</span>
  </div>
)

export default function ExpenseDetail({ id, setup, isMobile, onClose, onChanged }) {
  const [x, setX] = useState(null)
  const [err, setErr] = useState('')
  const [reason, setReason] = useState('')
  const [from, setFrom] = useState(setup.paid_from[0]?.key || '')
  const [busy, setBusy] = useState(false)
  const [big, setBig] = useState(false)
  const reasonBox = useRef(null)

  useEffect(() => {
    let live = true
    getExpense(id).then((r) => live && setX(r)).catch((e) => live && setErr(expError(e, 'Could not open this expense.')))
    return () => { live = false }
  }, [id])

  const run = (fn) => { setBusy(true); setErr(''); fn().then((r) => { setX(r); setReason(''); onChanged() }).catch((e) => setErr(expError(e))).finally(() => setBusy(false)) }
  const why = reason.trim()
  const can = x?.can || {}
  const askReason = can.approve || can.cancel
  const withReason = (fn) => () => {
    if (!why) { setErr('Type why in the reason box first.'); reasonBox.current?.focus(); return }
    run(() => fn(id, why))
  }

  const footer = x && (can.approve || can.pay || can.cancel) && (
    <>
      {can.approve && <button type="button" style={disabled(btnDanger, busy)} disabled={busy} onClick={withReason(rejectExpense)}><X size={16} />Reject</button>}
      {can.cancel && <button type="button" style={disabled(btnG, busy)} disabled={busy} onClick={withReason(cancelExpense)}><Ban size={16} />Cancel expense</button>}
      {can.approve && <button type="button" style={{ ...disabled({ ...btnP, background: '#17803D' }, busy), flex: 1 }} disabled={busy} onClick={() => run(() => approveExpense(id))}><Check size={16} />Approve</button>}
      {can.pay && <button type="button" style={{ ...disabled(btnP, busy || !from), flex: 1 }} disabled={busy || !from} onClick={() => run(() => payExpense(id, { paid_from: from }))}><Check size={16} />Mark paid</button>}
    </>
  )

  return (
    <Panel title={x ? `Expense ${x.code}` : 'Expense'} onClose={onClose} isMobile={isMobile} footer={footer}>
      <ErrorBox>{err}</ErrorBox>
      {!x && !err && <div style={{ color: ds.gray }}><Loading icon="bill" text="Getting this expense…" /></div>}
      {x && (
        <>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
            <div style={{ fontSize: 26, fontWeight: 800 }}>{money(x.amount)}</div><Pill state={x.state} />
          </div>
          <div>
            <Row k="For" v={x.description} />
            {x.paid_to && <Row k="Paid to" v={x.paid_to} />}
            <Row k="Date" v={shortDay(x.spent_on)} />
            <Row k="Category" v={x.category} />
            <Row k="Department" v={x.department} />
            <Row k="Paid from" v={x.paid_from_label} color={x.paid_from ? undefined : OWED} />
            {x.region && <Row k="Region" v={x.region} />}
            {x.note && <Row k="Note" v={x.note} />}
          </div>
          {x.receipt_url ? (
            <button type="button" onClick={() => setBig(!big)} aria-label={big ? 'Make the receipt smaller' : 'Enlarge the receipt'} style={{ border: `1px solid ${ds.border}`, borderRadius: 10, background: ds.light, padding: 0, cursor: 'pointer', flex: 'none' }}>
              <img src={x.receipt_url} alt="Receipt" style={{ display: 'block', width: '100%', maxHeight: big ? 'none' : 160, objectFit: 'contain', borderRadius: 10 }} />
            </button>
          ) : <div style={{ color: ds.gray, fontSize: 13.5 }}>{x.has_receipt ? 'The receipt photo could not be loaded.' : 'No receipt photo.'}</div>}
          <div style={{ display: 'grid', gap: 8 }}>
            {x.steps.map((s, i) => (
              <Step key={i} done bad={s.what === 'Rejected' || s.what === 'Cancelled'}>
                <b>{s.what}{s.by ? ` by ${s.by}` : ''}</b> <span style={{ color: ds.gray }}>{when(s.at, setup.today)}{s.reason ? ` · ${s.reason}` : ''}</span>
              </Step>
            ))}
            {x.state === 'waiting' && (
              <Step><b>{can.approve ? 'Waiting for you' : 'Waiting for approval'}</b> <span style={{ color: ds.gray }}>{setup.settings.approver === 'owner' ? 'owner' : 'owner or manager'}</span></Step>
            )}
          </div>
          {can.own_waiting && <Note icon={Clock}>You recorded this one, so someone else has to approve it.</Note>}
          {can.pay && <Choices label="Paid from" options={setup.paid_from} value={from} onChange={setFrom} />}
          {askReason && (
            <Field label={can.approve ? 'Reason, if you reject or cancel' : 'Reason, if you cancel'}>
              <input ref={reasonBox} style={inp} maxLength={300} placeholder="Type why" value={reason} onChange={(e) => setReason(e.target.value)} />
            </Field>
          )}
        </>
      )}
    </Panel>
  )
}

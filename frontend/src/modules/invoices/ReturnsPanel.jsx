/**
 * frontend/src/modules/invoices/ReturnsPanel.jsx
 * RETURNS-1 — returns and refunds. ReturnsPanel sits in a paid invoice's window (earlier returns + "Return or refund");
 * ReturnsList is the Sales > Returns tab (managers approve or reject; reps see their own requests).
 */
import Loading from '../../components/Loading'
import { useCallback, useEffect, useState } from 'react'
import { Undo2 } from 'lucide-react'
import { ds } from '../../utils/ds'
import { getReturnable, requestReturn, listReturns, approveReturn, rejectReturn, cancelReturn, apiError } from '../../services/invoices.service'
import { naira, niceDate, card, lab, inp, btnP, btnG, disabled } from './invoiceUi'
import { useStock } from './useStock'

const REASONS = [['wrong_size', 'Wrong size'], ['changed_mind', 'Changed their mind'], ['faulty', 'Faulty'], ['other', 'Other']]
const METHODS = [['bank_transfer', 'Bank transfer'], ['cash', 'Cash'], ['pos', 'POS'], ['credit', 'Store credit']]
const PILL = { pending: ['Waiting for approval', '#FFF3E0', '#C05A00'], approved: ['Approved', '#E8F8EE', '#1A7A40'],
  rejected: ['Rejected', '#FFE8E8', '#C0392B'], cancelled: ['Cancelled', '#F3F4F6', '#6B7280'] }
const reasonText = (r) => (REASONS.find(([k]) => k === r) || [])[1] || r
const methodText = (m) => (METHODS.find(([k]) => k === m) || [])[1] || m

function Pill({ status }) {
  const [label, bg, fg] = PILL[status] || [status, '#F3F4F6', '#4B5563']
  return <span style={{ background: bg, color: fg, borderRadius: 999, padding: '2px 10px', fontSize: 12, fontWeight: 600 }}>{label}</span>
}

function ReturnRow({ r, manager, mine, busy, onApprove, onReject, onCancel }) {
  return (
    <div style={{ ...card, display: 'grid', gap: 6 }}>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        <strong style={{ color: ds.dark }}>{r.number || 'Return'}</strong>
        <Pill status={r.status} />
        <span style={{ color: ds.gray, fontSize: 13 }}>Invoice {r.invoice_number || ''} · {r.customer_name || 'Customer'}</span>
        <strong style={{ marginLeft: 'auto', color: ds.dark }}>{naira(r.amount)}</strong>
      </div>
      <div style={{ color: ds.gray, fontSize: 13 }}>
        {(r.items || []).map((i) => `${i.quantity} × ${i.description}${i.variant ? ` (${i.variant})` : ''}${i.condition === 'damaged' ? ' – damaged' : ''}`).join(', ')}
      </div>
      <div style={{ color: ds.gray, fontSize: 13 }}>
        {reasonText(r.reason)} · paid back by {methodText(r.refund_method).toLowerCase()} · asked {niceDate(r.requested_at)}
        {r.requested_by_name ? ` by ${r.requested_by_name}` : ''}{r.decided_by_name && r.status !== 'pending' ? ` · decided by ${r.decided_by_name}` : ''}
      </div>
      {r.note && <div style={{ fontSize: 13, color: ds.dark }}>Note: {r.note}</div>}
      {r.status === 'pending' && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          {mine && <button type="button" style={disabled(btnG, busy)} disabled={busy} onClick={() => onCancel(r.id)}>Cancel request</button>}
          {manager && <>
            <button type="button" style={disabled(btnG, busy)} disabled={busy} onClick={() => onReject(r.id)}>Reject</button>
            <button type="button" style={disabled(btnP, busy)} disabled={busy} onClick={() => onApprove(r.id)}>Approve refund</button>
          </>}
        </div>
      )}
    </div>
  )
}

export function ReturnsList({ onChanged }) {
  const [rows, setRows] = useState(null)
  const [manager, setManager] = useState(false)
  const [filter, setFilter] = useState('pending')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => {
    listReturns(filter ? { status: filter } : {}).then((r) => { setRows(r?.items || []); setManager(!!r?.can_approve) })
      .catch((e) => setErr(apiError(e)))
  }, [filter])
  useEffect(() => { load() }, [load])
  const run = (fn) => { setBusy(true); setErr(''); fn().then(() => { load(); onChanged?.() }).catch((e) => setErr(apiError(e))).finally(() => setBusy(false)) }
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {[['pending', 'Waiting'], ['approved', 'Approved'], ['rejected', 'Rejected'], ['', 'All']].map(([k, label]) => (
          <button key={k || 'all'} type="button" onClick={() => setFilter(k)}
            style={{ ...btnG, minHeight: 36, ...(filter === k ? { background: ds.mint, borderColor: ds.teal } : {}) }}>{label}</button>
        ))}
      </div>
      {err && <div role="alert" style={{ background: '#FFF5F5', border: '1px solid #F5C2C2', color: '#9B2C2C', borderRadius: 10, padding: '10px 14px', fontSize: 14 }}>{err}</div>}
      {rows === null && !err && <div style={{ color: ds.gray }}><Loading list /></div>}
      {rows && rows.length === 0 && <div style={{ ...card, color: ds.gray }}>No returns here. To start one, open a paid invoice and choose Return or refund.</div>}
      {(rows || []).map((r) => (
        <ReturnRow key={r.id} r={r} manager={manager} mine busy={busy}
          onApprove={(id) => run(() => approveReturn(id))}
          onReject={(id) => run(() => rejectReturn(id))}
          onCancel={(id) => run(() => cancelReturn(id))} />
      ))}
    </div>
  )
}

function ReturnDialog({ info, onClose, onDone }) {
  const { locations } = useStock()
  const [qty, setQty] = useState({})
  const [cond, setCond] = useState({})
  const [reason, setReason] = useState('wrong_size')
  const [method, setMethod] = useState('bank_transfer')
  const [note, setNote] = useState('')
  const [loc, setLoc] = useState(info.invoice.location_id || '')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const total = info.lines.reduce((s, l) => s + (Number(qty[l.invoice_item_id]) || 0) * l.unit_price, 0)
  const picks = info.lines.filter((l) => Number(qty[l.invoice_item_id]) > 0)
  const needsLoc = info.invoice.stock_tracked && picks.some((l) => (cond[l.invoice_item_id] || 'restock') === 'restock')
  const submit = () => {
    setBusy(true); setErr('')
    requestReturn(info.invoice.id, {
      items: picks.map((l) => ({ invoice_item_id: l.invoice_item_id, quantity: Number(qty[l.invoice_item_id]), condition: cond[l.invoice_item_id] || 'restock' })),
      reason, refund_method: method, note: note.trim() || undefined, location_id: needsLoc && loc ? loc : undefined,
    }).then(onDone).catch((e) => { setErr(apiError(e)); setBusy(false) })
  }
  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.4)', zIndex: 80, display: 'grid', placeItems: 'center', padding: 14 }}>
      <div role="dialog" aria-modal="true" aria-label="Return or refund" style={{ ...card, width: 'min(560px, 100%)', maxHeight: '90vh', overflow: 'auto', display: 'grid', gap: 14 }}>
        <h2 style={{ margin: 0, fontSize: 20, color: ds.dark }}>Return or refund · {info.invoice.number}</h2>
        {info.lines.map((l) => (
          <div key={l.invoice_item_id} style={{ display: 'grid', gridTemplateColumns: '1fr 80px', gap: 8, alignItems: 'center' }}>
            <div>
              <div style={{ color: ds.dark, fontSize: 14 }}>{l.description}{l.variant ? ` (${l.variant})` : ''}</div>
              <div style={{ color: ds.gray, fontSize: 12 }}>{naira(l.unit_price)} each · {l.returnable} can still come back</div>
              {Number(qty[l.invoice_item_id]) > 0 && info.invoice.stock_tracked && (
                <select aria-label="Condition" style={{ ...inp, marginTop: 6, minHeight: 36 }} value={cond[l.invoice_item_id] || 'restock'}
                  onChange={(e) => setCond({ ...cond, [l.invoice_item_id]: e.target.value })}>
                  <option value="restock">Good: put back in stock</option>
                  <option value="damaged">Damaged: do not restock</option>
                </select>
              )}
            </div>
            <input type="number" min="0" max={l.returnable} disabled={!l.returnable} aria-label={`Quantity of ${l.description}`} style={inp}
              value={qty[l.invoice_item_id] ?? ''} placeholder="0" onChange={(e) => setQty({ ...qty, [l.invoice_item_id]: e.target.value })} />
          </div>
        ))}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
          <label><span style={lab}>Why</span><select style={inp} value={reason} onChange={(e) => setReason(e.target.value)}>
            {REASONS.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label><span style={lab}>Pay back by</span><select style={inp} value={method} onChange={(e) => setMethod(e.target.value)}>
            {METHODS.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          {needsLoc && <label><span style={lab}>Goods go back to</span><select style={inp} value={loc} onChange={(e) => setLoc(e.target.value)}>
            {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>}
        </div>
        <label><span style={lab}>Note (optional)</span><input style={inp} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></label>
        <div style={{ color: ds.dark }}>Refund: <strong>{naira(total)}</strong> <span style={{ color: ds.gray, fontSize: 13 }}>(up to {naira(info.refundable)})</span></div>
        {err && <div role="alert" style={{ background: '#FFF5F5', border: '1px solid #F5C2C2', color: '#9B2C2C', borderRadius: 10, padding: '10px 14px', fontSize: 14 }}>{err}</div>}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
          <button type="button" style={btnG} onClick={onClose}>Close</button>
          <button type="button" style={disabled(btnP, busy || !picks.length)} disabled={busy || !picks.length} onClick={submit}>{busy ? 'Sending…' : 'Send return'}</button>
        </div>
      </div>
    </div>
  )
}

export default function ReturnsPanel({ doc, onChanged }) {
  const [info, setInfo] = useState(null)
  const [rows, setRows] = useState([])
  const [open, setOpen] = useState(false)
  const [msg, setMsg] = useState('')
  const load = useCallback(() => {
    getReturnable(doc.id).then(setInfo).catch(() => setInfo(null))
    listReturns({ invoice_id: doc.id }).then((r) => setRows(r?.items || [])).catch(() => setRows([]))
  }, [doc.id])
  useEffect(() => { load() }, [load, doc.amount_paid, doc.status])
  if (!info || (!info.can_return && !rows.length)) return null
  return (
    <div style={{ ...card, display: 'grid', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <strong style={{ color: ds.dark }}>Returns and refunds</strong>
        {info.can_return && info.lines.some((l) => l.returnable > 0) && info.refundable > 0 &&
          <button type="button" style={{ ...btnG, marginLeft: 'auto' }} onClick={() => { setMsg(''); setOpen(true) }}><Undo2 size={16} />Return or refund</button>}
      </div>
      {msg && <div role="status" style={{ background: ds.mint, border: `1px solid ${ds.teal}`, borderRadius: 10, padding: '10px 14px', fontSize: 14, color: ds.dark }}>{msg}</div>}
      {rows.map((r) => (
        <div key={r.id} style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', fontSize: 14 }}>
          <span style={{ color: ds.dark }}>{r.number || 'Return'}</span><Pill status={r.status} />
          <span style={{ color: ds.gray }}>{niceDate(r.requested_at)}{r.requested_by_name ? ` · ${r.requested_by_name}` : ''}</span>
          <strong style={{ marginLeft: 'auto' }}>{naira(r.amount)}</strong>
        </div>
      ))}
      {open && <ReturnDialog info={info} onClose={() => setOpen(false)}
        onDone={(r) => { setOpen(false); setMsg(r?.status === 'approved' ? `Refund approved: ${r.number}. Pay the customer ${naira(r.amount)}.` : 'Sent. A manager will approve it.'); load(); onChanged?.() }} />}
    </div>
  )
}

/**
 * frontend/src/modules/inventory/StockApprovals.jsx
 * STOCK-2b — draft invoices whose rep asked to take stock from another location. Opening one lets an
 * owner / ops manager / admin approve (the invoice is issued) or reject it.
 */
import Loading from '../../components/Loading'
import { useCallback, useEffect, useState } from 'react'
import { CheckCircle2 } from 'lucide-react'
import { ds } from '../../utils/ds'
import { getApprovals, stockError } from '../../services/inventory.service'
import { getDiscountApprovals, approveDiscount, rejectDiscount } from '../../services/invoices.service'   // DISCOUNT-1
import InvoiceEditor from '../invoices/InvoiceEditor'
import { card, nairaShort, errBox, dateTime, btnP, btnG, btnDanger, inp, disabled } from './stockUi'

/** DISCOUNT-1 — a rep's extra discount waiting for a manager. Approve lets the sale go on; decline cancels it and puts the goods back. */
function DiscountCard({ r, onDone, onError }) {
  const [busy, setBusy] = useState(false)
  const [declining, setDeclining] = useState(false)
  const [note, setNote] = useState('')
  const act = async (fn) => {
    setBusy(true); onError('')
    try { await fn(); onDone() } catch (e) { onError(stockError(e, 'That did not work. Please try again.')) } finally { setBusy(false) }
  }
  return (
    <div style={{ ...card, display: 'grid', gap: 8 }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <b style={{ flex: 1, color: ds.dark }}>{r.customer_name || 'No name'}</b>
        <span style={{ color: ds.dark, fontWeight: 600 }}>{nairaShort(r.total)}</span>
      </div>
      <div style={{ color: ds.gray, fontSize: 13.5 }}>{[r.rep_name, r.number, r.location, dateTime(r.requested_at)].filter(Boolean).join(' · ')}</div>
      <div style={{ fontSize: 14, color: ds.dark }}>
        Before the extra discount {nairaShort(r.before_extra)}. Extra discount <b style={{ color: '#C05A00' }}>{nairaShort(r.extra)}{r.percent ? ` (about ${Math.round(r.percent)}%)` : ''}</b>.
      </div>
      {r.reason && <div style={{ fontSize: 13, color: ds.gray }}>Reason: “{r.reason}”</div>}
      {declining ? (
        <div style={{ display: 'grid', gap: 8 }}>
          <input style={inp} aria-label="Why are you declining? (optional)" placeholder="Why? (optional, the rep sees this)" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" style={{ ...btnDanger, ...(busy ? disabled : {}) }} disabled={busy} onClick={() => act(() => rejectDiscount(r.id, note.trim()))}>Decline and cancel the sale</button>
            <button type="button" style={btnG} disabled={busy} onClick={() => setDeclining(false)}>Back</button>
          </div>
        </div>
      ) : (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" style={{ ...btnP, ...(busy ? disabled : {}) }} disabled={busy} onClick={() => act(() => approveDiscount(r.id))}>{busy ? 'Working…' : 'Approve discount'}</button>
          <button type="button" style={btnG} disabled={busy} onClick={() => setDeclining(true)}>Decline</button>
        </div>
      )}
    </div>
  )
}

export default function StockApprovals({ onChanged }) {
  const [disc, setDisc] = useState([])
  const loadDisc = useCallback(() => getDiscountApprovals().then((r) => setDisc(r?.items || [])).catch(() => setDisc([])), [])
  useEffect(() => { loadDisc() }, [loadDisc])
  const [rows, setRows] = useState(null)
  const [err, setErr] = useState('')
  const [open, setOpen] = useState(null)
  const load = useCallback(() => getApprovals()
    .then((r) => { setRows(r?.items || []); setErr('') })
    .catch((e) => { setErr(stockError(e, 'Could not load the approvals. Please refresh.')); setRows([]) }), [])
  useEffect(() => { load() }, [load])

  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <p style={{ margin: 0, color: ds.gray, fontSize: 14 }}>Reps asking to sell stock from a location other than their invoice's. The goods are already held for these customers.</p>
      {err && <div role="alert" style={errBox}>{err}</div>}
      {disc.length > 0 && (
        <div style={{ display: 'grid', gap: 10 }}>
          <b style={{ color: ds.dark }}>Discounts waiting ({disc.length})</b>
          {disc.map((r) => <DiscountCard key={r.id} r={r} onError={setErr} onDone={() => { loadDisc(); load(); onChanged?.() }} />)}
        </div>
      )}
      {rows === null ? <p style={{ color: ds.gray }}><Loading list /></p>
        : rows.length === 0 && disc.length === 0 ? (
          <div style={{ ...card, textAlign: 'center', color: ds.gray }}>
            <CheckCircle2 size={26} color={ds.teal} />
            <p style={{ margin: '8px 0 0' }}>Nothing waiting for approval.</p>
          </div>
        ) : rows.map((r) => (
          <button key={r.id} type="button" onClick={() => setOpen(r.id)}
            style={{ ...card, textAlign: 'left', cursor: 'pointer', fontFamily: ds.fontDm, display: 'grid', gap: 6, width: '100%' }}>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <b style={{ flex: 1, color: ds.dark }}>{r.customer_name || 'No name'}</b>
              <span style={{ color: ds.dark, fontWeight: 600 }}>{nairaShort(r.total)}</span>
            </div>
            <div style={{ color: ds.gray, fontSize: 13.5 }}>{[r.rep_name, `sells from ${r.location || '—'}`, dateTime(r.requested_at)].filter(Boolean).join(' · ')}</div>
            <div style={{ fontSize: 13.5, color: ds.dark }}>
              {r.lines.map((l, i) => (
                <span key={i}>{i > 0 ? ', ' : ''}{l.units} × {l.description}{l.elsewhere ? <b style={{ color: '#C05A00' }}> from {l.from}</b> : ''}</span>
              ))}
            </div>
            {r.note && <div style={{ fontSize: 13, color: ds.gray }}>“{r.note}”</div>}
          </button>
        ))}
      {open && <InvoiceEditor docId={open} onClose={() => setOpen(null)} onChanged={() => { load(); onChanged?.() }} />}
    </div>
  )
}

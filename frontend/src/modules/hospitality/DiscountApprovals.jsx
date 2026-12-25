/**
 * frontend/src/modules/hospitality/DiscountApprovals.jsx
 * BOOKING-FLOW-1 (stage D) — the manager's "Needs you now" card on Today: discounts front desk asked for that are above
 * their limit, on rooms and on food and drink orders. Approve (goes on the bill) or decline, from any phone or laptop. Shown to managers only.
 */
import { useCallback, useEffect, useState } from 'react'
import { Percent } from 'lucide-react'
import { ds } from '../../utils/ds'
import { btnP, btnG, disabled, errBox, nairaShort, inp } from '../inventory/stockUi'
import { getDiscountRequests, decideDiscount, hospError, toNaira, niceDay } from '../../services/hospitality.service'
import CorrectionApprovals from './CorrectionApprovals'

const money = (k) => nairaShort(toNaira(k))

/** The manager's waiting list: order changes (ORDER-CORR-1), then discounts. */
export default function Approvals(props) {
  return <><CorrectionApprovals {...props} /><DiscountApprovals {...props} /></>
}

function DiscountApprovals({ property, signal, onChanged }) {
  const [rows, setRows] = useState([])
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState('')
  const [declining, setDeclining] = useState('')
  const [note, setNote] = useState('')
  const load = useCallback(() => { getDiscountRequests(property.id).then(setRows).catch((e) => setErr(hospError(e))) }, [property.id])
  useEffect(() => { load() }, [load, signal])

  const decide = async (q, approve) => {
    setBusy(q.id); setErr('')
    try { await decideDiscount(q.id, approve, approve ? null : note.trim()); setDeclining(''); setNote(''); load(); if (onChanged) onChanged() } catch (e) { setErr(hospError(e)); load() } finally { setBusy('') }
  }
  if (!rows.length && !err) return null
  return (
    <section aria-label="Discounts waiting for approval" style={{ background: '#FFF7E0', border: '1px solid #F0D78A', borderRadius: 12, padding: '14px 16px', display: 'grid', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <Percent size={20} color="#B45309" aria-hidden="true" />
        <h3 style={{ margin: 0, fontSize: 14, letterSpacing: '.08em', textTransform: 'uppercase', color: '#7A5300' }}>Needs you now · Discounts to approve</h3>
      </div>
      {err && <div style={errBox} role="alert">{err}</div>}
      {rows.map((q) => (
        <div key={q.id} style={{ background: '#fff', border: `1px solid ${ds.border}`, borderRadius: 10, padding: '12px 14px', display: 'grid', gap: 8 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', color: ds.dark }}>
            <strong>{q.order_id ? `${q.guest_name} · order #${q.order_number}` : q.group_name ? `${q.group_name} · ${q.rooms} rooms` : q.guest_name}</strong>
            <strong>{money(q.amount_kobo)} off{q.percent ? ` (${q.percent}%)` : ''}</strong>
          </div>
          <div style={{ color: ds.gray, fontSize: 14 }}>
            {q.requested_by_name || 'Front desk'} asks: “{q.reason}” · {q.order_id ? `order total ${money(q.order_total_kobo)}` : `room total ${money(q.room_total_kobo)}`}{q.check_in ? ` · from ${niceDay(q.check_in)}` : ''}{q.limit_pct ? ` · their limit is ${q.limit_pct}%` : ''}
          </div>
          {declining === q.id ? (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <input aria-label="Reason for declining (optional)" style={{ ...inp, flex: '1 1 220px' }} maxLength={200} placeholder="Reason (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
              <button type="button" style={disabled(btnP, busy === q.id)} disabled={busy === q.id} onClick={() => decide(q, false)}>Decline</button>
              <button type="button" style={btnG} onClick={() => { setDeclining(''); setNote('') }}>Back</button>
            </div>
          ) : (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" style={disabled(btnP, busy === q.id)} disabled={busy === q.id} onClick={() => decide(q, true)}>Approve {money(q.amount_kobo)}</button>
              <button type="button" style={btnG} disabled={busy === q.id} onClick={() => { setDeclining(q.id); setNote('') }}>Decline</button>
            </div>)}
        </div>))}
    </section>
  )
}

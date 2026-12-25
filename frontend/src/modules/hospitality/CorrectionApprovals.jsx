/**
 * frontend/src/modules/hospitality/CorrectionApprovals.jsx
 * ORDER-CORR-1: order cancellations and corrections the front desk asked for. Before, after, stock and money; approve or
 * decline. Shown to managers only, beside the discounts waiting for approval.
 */
import { useCallback, useEffect, useState } from 'react'
import { PencilLine } from 'lucide-react'
import { ds } from '../../utils/ds'
import { btnP, btnG, disabled, errBox, naira, inp } from '../inventory/stockUi'
import { getOrderCorrections, decideOrderCorrection, hospError, toNaira } from '../../services/hospitality.service'
import { moneyLines, stockLines } from './correctionLogic'

const money = (k) => naira(toNaira(k))

export default function CorrectionApprovals({ property, signal, onChanged }) {
  const [rows, setRows] = useState([])
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState('')
  const [declining, setDeclining] = useState('')
  const [note, setNote] = useState('')
  const load = useCallback(() => { getOrderCorrections(property.id).then(setRows).catch((e) => setErr(hospError(e))) }, [property.id])
  useEffect(() => { load() }, [load, signal])
  const decide = async (q, approve) => {
    setBusy(q.id); setErr('')
    try { await decideOrderCorrection(q.id, approve, approve ? null : note.trim()); setDeclining(''); setNote(''); load(); if (onChanged) onChanged() } catch (e) { setErr(hospError(e)); load() } finally { setBusy('') }
  }
  if (!rows.length && !err) return null
  return (
    <section aria-label="Order changes waiting for approval" style={{ background: '#FFF7E0', border: '1px solid #F0D78A', borderRadius: 12, padding: '14px 16px', display: 'grid', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <PencilLine size={20} color="#B45309" aria-hidden="true" />
        <h3 style={{ margin: 0, fontSize: 14, letterSpacing: '.08em', textTransform: 'uppercase', color: '#7A5300' }}>Needs you now · Order changes to approve</h3>
      </div>
      {err && <div style={errBox} role="alert">{err}</div>}
      {rows.map((q) => {
        const s = q.summary || {}
        return (
          <div key={q.id} style={{ background: '#fff', border: `1px solid ${ds.border}`, borderRadius: 10, padding: '12px 14px', display: 'grid', gap: 6 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', color: ds.dark }}>
              <strong>{s.kind === 'cancel' ? 'Cancel' : 'Correct'} order #{s.order_number} · {s.where}</strong>
              <strong>{money(s.total_before_kobo)} → {money(s.total_after_kobo)}</strong>
            </div>
            <div style={{ color: ds.gray, fontSize: 14 }}>{q.requested_by_name || 'Front desk'} asks: “{q.reason}”</div>
            {(s.items || []).map((i) => <span key={i.name + i.from} style={{ color: ds.dark, fontSize: 14 }}>{i.name}: {i.from} → {i.to}</span>)}
            {stockLines(s.stock).map((w) => <span key={w} style={{ color: ds.gray, fontSize: 13 }}>{w}</span>)}
            {moneyLines(s.money, money).map((w) => <strong key={w} style={{ color: '#7A4E00', fontSize: 14 }}>{w}</strong>)}
            {s.closed_day && <span style={{ color: '#7A4E00', fontSize: 13 }}>{s.closed_day} is closed: its figures stay, and this is recorded today.</span>}
            {declining === q.id ? (
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <input aria-label="Reason for declining (optional)" style={{ ...inp, flex: '1 1 220px' }} maxLength={200} placeholder="Reason (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
                <button type="button" style={disabled(btnP, busy === q.id)} disabled={busy === q.id} onClick={() => decide(q, false)}>Decline</button>
                <button type="button" style={btnG} onClick={() => { setDeclining(''); setNote('') }}>Back</button>
              </div>
            ) : (
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button type="button" style={disabled(btnP, busy === q.id)} disabled={busy === q.id} onClick={() => decide(q, true)}>Approve</button>
                <button type="button" style={btnG} disabled={busy === q.id} onClick={() => { setDeclining(q.id); setNote('') }}>Decline</button>
              </div>)}
          </div>)
      })}
    </section>
  )
}

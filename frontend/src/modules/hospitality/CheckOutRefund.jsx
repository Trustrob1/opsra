/**
 * REFUND-1: check-out when the hotel holds the guest's money. Shows what is owed with the ledger, takes where to
 * send it, and checks the guest out with a refund request for the owner and manager.
 */
import { useEffect, useState } from 'react'
import { ds } from '../../utils/ds'
import { lab, inp, btnP, btnG, disabled, errBox } from '../inventory/stockUi'
import { checkOutGuest, getRefundRequest, hospError, toKobo } from '../../services/hospitality.service'
import { Ledger, Owed, RefundForm } from './RefundParts'
import { EMPTY_REFUND, refundBody, refundWhy } from './refundLogic'
import Ic from './BtnIcon'
import Loading from '../../components/Loading'

export default function CheckOutRefund({ reservation, busy, run, canManage, onReturnNow, onBack, caution = null, blocked = '' }) {
  const [d, setD] = useState(null)
  const [fail, setFail] = useState('')
  const [form, setForm] = useState(EMPTY_REFUND)
  useEffect(() => { getRefundRequest(reservation.id).then(setD).catch((e) => setFail(hospError(e))) }, [reservation.id])
  const [keep, setKeep] = useState('')            // LONG-STAY-1: a manager may keep part of unused long-stay money
  const [keepWhy, setKeepWhy] = useState('')
  const decide = d?.leave_rule === 'manager'
  const keepKobo = decide ? toKobo(keep) || 0 : 0
  const back = d ? d.amount_kobo - keepKobo : 0
  const why = decide && !canManage ? 'A manager must decide the refund for this long stay.'
    : keepKobo > (d?.amount_kobo || 0) ? 'You can’t keep more than the unused money.'
      : keepKobo && keepWhy.trim().length < 3 ? 'Say why money is being kept.' : back > 0 ? refundWhy(form) : ''
  const off = busy || !d || !!why || !!blocked
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      {fail && <div style={errBox} role="alert">{fail}</div>}
      {!d && !fail && <Loading />}
      {d && <><Owed label="The hotel owes this guest" kobo={back} /><Ledger rows={d.ledger} /></>}
      {decide && canManage && (
        <div style={{ display: 'grid', gap: 8, border: '1px solid #E5C27A', borderRadius: 12, padding: '10px 14px' }}>
          <div><label style={lab} htmlFor="rf-keep">Keep part of it? (₦, optional)</label><input id="rf-keep" style={inp} inputMode="decimal" value={keep} onChange={(e) => setKeep(e.target.value.replace(/[^0-9.]/g, ''))} /></div>
          {keepKobo > 0 && <div><label style={lab} htmlFor="rf-keep-why">Why?</label><input id="rf-keep-why" style={inp} maxLength={200} value={keepWhy} onChange={(e) => setKeepWhy(e.target.value)} /></div>}
        </div>)}
      {(!d || back > 0) && <RefundForm value={form} onChange={setForm} />}
      <button type="button" style={disabled({ ...btnP, minHeight: 46, justifyContent: 'center' }, off)} disabled={off}
        onClick={() => run(async () => { await checkOutGuest(reservation.id, null, back > 0 ? refundBody(form) : null, { ...(keepKobo ? { keep_kobo: keepKobo, keep_reason: keepWhy.trim() } : {}), ...(caution ? { caution } : {}) }); window.dispatchEvent(new Event('opsra:refunds-changed')) })}><Ic n="checkout" />{d && back <= 0 ? 'Check out' : 'Check out and send refund request'}</button>
      {blocked && <p role="status" style={{ margin: 0, color: '#92400E', fontSize: 13, fontWeight: 700 }}>{blocked}</p>}
      {why && <p role="status" style={{ margin: 0, color: ds.gray, fontSize: 13 }}>{why}</p>}
      <p style={{ margin: 0, color: ds.gray, fontSize: 13 }}>The room is freed now. The owner and manager are told at once.</p>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {canManage && <button type="button" style={btnG} onClick={onReturnNow}><Ic n="refund" />I have already returned it</button>}
        <button type="button" style={btnG} onClick={onBack}><Ic n="back" />Back</button>
      </div>
    </div>
  )
}

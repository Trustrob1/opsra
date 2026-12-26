/**
 * REFUND-1: check-out when the hotel holds the guest's money. Shows what is owed with the ledger, takes where to
 * send it, and checks the guest out with a refund request for the owner and manager.
 */
import { useEffect, useState } from 'react'
import { ds } from '../../utils/ds'
import { btnP, btnG, disabled, errBox } from '../inventory/stockUi'
import { checkOutGuest, getRefundRequest, hospError } from '../../services/hospitality.service'
import { Ledger, Owed, RefundForm } from './RefundParts'
import { EMPTY_REFUND, refundBody, refundWhy } from './refundLogic'
import Ic from './BtnIcon'
import Loading from '../../components/Loading'

export default function CheckOutRefund({ reservation, busy, run, canManage, onReturnNow, onBack }) {
  const [d, setD] = useState(null)
  const [fail, setFail] = useState('')
  const [form, setForm] = useState(EMPTY_REFUND)
  useEffect(() => { getRefundRequest(reservation.id).then(setD).catch((e) => setFail(hospError(e))) }, [reservation.id])
  const why = refundWhy(form)
  const off = busy || !d || !!why
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      {fail && <div style={errBox} role="alert">{fail}</div>}
      {!d && !fail && <Loading />}
      {d && <><Owed label="The hotel owes this guest" kobo={d.amount_kobo} /><Ledger rows={d.ledger} /></>}
      <RefundForm value={form} onChange={setForm} />
      <button type="button" style={disabled({ ...btnP, minHeight: 46, justifyContent: 'center' }, off)} disabled={off}
        onClick={() => run(async () => { await checkOutGuest(reservation.id, null, refundBody(form)); window.dispatchEvent(new Event('opsra:refunds-changed')) })}><Ic n="checkout" />Check out and send refund request</button>
      {why && <p role="status" style={{ margin: 0, color: ds.gray, fontSize: 13 }}>{why}</p>}
      <p style={{ margin: 0, color: ds.gray, fontSize: 13 }}>The room is freed now. The owner and manager are told at once.</p>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {canManage && <button type="button" style={btnG} onClick={onReturnNow}><Ic n="refund" />I have already returned it</button>}
        <button type="button" style={btnG} onClick={onBack}><Ic n="back" />Back</button>
      </div>
    </div>
  )
}
